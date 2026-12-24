import { prisma } from "@/lib/db/client";
import { sendEmail } from "@/lib/email/send";
import { notificationEmail } from "@/lib/email/templates";
import { emailBrandFromTenant } from "@/lib/email/branding";
import { sendPushNotification } from "@/lib/notifications";
import { logger } from "@/lib/logger";
import { DomainError } from "@/lib/api/domain-error";
import { enqueue } from "@/lib/outbox";
import { drainSoon } from "@/lib/outbox/run";
import { categoryOf, phoneOptOut, readPrefs, wantsEmail, wantsPush, type NotificationPrefs } from "./preferences";
import { PHONE_CHANNELS, phoneSkipReason } from "./phone-channels";
import { publishInboxChanged } from "./live";
import type {
  AppModule,
  NotificationAudienceType,
  NotificationChannel,
  NotificationMessage,
} from "@/lib/generated/prisma/client";

const ALL_CHANNELS: NotificationChannel[] = ["SMS", "EMAIL", "MESSAGE", "IN_APP"];

export type AudienceUser = {
  id: string;
  email: string;
  phone: string | null;
  firstName: string | null;
  lastName: string | null;
  expoPushTokens: string[];
};

export async function getChannelSettings(tenantId: string, module: AppModule) {
  const rows = await prisma.notificationChannelSetting.findMany({
    where: { tenantId, module },
  });
  const byChannel = new Map(rows.map((row) => [row.channel, row.enabled]));
  return ALL_CHANNELS.map((channel) => ({
    channel,
    enabled: byChannel.get(channel) ?? true,
  }));
}

export async function upsertChannelSettings(
  tenantId: string,
  module: AppModule,
  updates: { channel: NotificationChannel; enabled: boolean }[]
) {
  await prisma.$transaction(
    updates.map((update) =>
      prisma.notificationChannelSetting.upsert({
        where: {
          tenantId_module_channel: {
            tenantId,
            module,
            channel: update.channel,
          },
        },
        create: {
          tenantId,
          module,
          channel: update.channel,
          enabled: update.enabled,
        },
        update: { enabled: update.enabled },
      })
    )
  );
  return getChannelSettings(tenantId, module);
}

export async function resolveAudience(input: {
  tenantId: string;
  module: AppModule;
  audienceType: NotificationAudienceType;
  audienceIds: string[];
}): Promise<AudienceUser[]> {
  const base = {
    tenantId: input.tenantId,
    status: "ACTIVE" as const,
    activeModules: { has: input.module },
  };

  const select = {
    id: true,
    email: true,
    phone: true,
    firstName: true,
    lastName: true,
    expoPushTokens: true,
  };

  if (input.audienceType === "USERS") {
    if (input.audienceIds.length === 0) return [];
    return prisma.tenantUser.findMany({
      where: { ...base, id: { in: input.audienceIds } },
      select,
    });
  }

  if (input.audienceType === "STATION") {
    if (input.audienceIds.length === 0) return [];
    return prisma.tenantUser.findMany({
      where: {
        ...base,
        stations: { some: { id: { in: input.audienceIds }, tenantId: input.tenantId } },
      },
      select,
    });
  }

  if (input.audienceType === "ORGANIZATION") {
    if (input.audienceIds.length === 0) return [];
    return prisma.tenantUser.findMany({
      where: {
        ...base,
        OR: [
          { organizationId: { in: input.audienceIds } },
          { stations: { some: { organizationId: { in: input.audienceIds } } } },
          { ownedOrganizations: { some: { id: { in: input.audienceIds } } } },
        ],
      },
      select,
    });
  }

  return prisma.tenantUser.findMany({ where: base, select });
}

/* -------------------------------------------------------------------------- */
/* NOT-001: queued delivery through the outbox                                 */
/* -------------------------------------------------------------------------- */

export const NOTIFICATION_EVENT = "notification.dispatch";
const MAX_DELIVERY_ATTEMPTS = 5;
const OPTED_OUT = "Turned off by the recipient.";
/** NOT-004: an announcement SMS or WhatsApp queued during the recipient's quiet hours (the inbox copy still lands). */
export const QUIET_HOURS = "Held back: the recipient's quiet hours.";
const PUSH_TZ = process.env.JOBS_TZ || "Africa/Lagos";

const messageInclude = {
  createdBy: { select: { id: true, firstName: true, lastName: true, email: true } },
  _count: { select: { deliveries: true } },
} as const;

/**
 * Accept a DRAFT message for sending. In ONE transaction: claim it
 * (DRAFT → QUEUED, so a double click cannot send twice), create a delivery row
 * per recipient and channel, and queue the outbox event that sends them.
 * Returns immediately; e-mails go out after the response (and are retried).
 * Call in tenant context.
 */
export async function queueNotificationMessage(message: NotificationMessage) {
  const [settings, recipients] = await Promise.all([
    getChannelSettings(message.tenantId, message.module),
    resolveAudience({
      tenantId: message.tenantId,
      module: message.module,
      audienceType: message.audienceType,
      audienceIds: message.audienceIds,
    }),
  ]);
  const enabled = new Set(settings.filter((s) => s.enabled).map((s) => s.channel));
  const channels = message.channels.filter((channel) => enabled.has(channel));
  const now = new Date();
  // NOT-003: a recipient who turned e-mail off for this kind of message gets an honest SKIPPED row.
  const category = categoryOf(message);
  const wantsPhone = channels.some((c) => PHONE_CHANNELS.includes(c));
  const prefRows = channels.includes("EMAIL") || wantsPhone
    ? await prisma.tenantUser.findMany({ where: { id: { in: recipients.map((r) => r.id) }, tenantId: message.tenantId }, select: { id: true, notificationPrefs: true } })
    : [];
  const noEmail = new Set(prefRows.filter((u) => !wantsEmail(readPrefs(u.notificationPrefs), category)).map((u) => u.id));
  // NOT-004: each person's SMS and WhatsApp switch (unset = their push switch); quiet hours hold announcements.
  const prefsById = new Map<string, NotificationPrefs>(prefRows.map((u) => [u.id, readPrefs(u.notificationPrefs)]));
  const phoneMissing = (userId: string, channel: NotificationChannel): string | null => {
    const prefs = prefsById.get(userId);
    if (!prefs || !PHONE_CHANNELS.includes(channel)) return null;
    const out = phoneOptOut(prefs, category, channel === "SMS" ? "sms" : "whatsapp", now, PUSH_TZ);
    return out === "off" ? OPTED_OUT : out === "quiet" ? QUIET_HOURS : null;
  };

  const rows = recipients.flatMap((user) =>
    channels.map((channel) => {
      const missing =
        channel === "EMAIL" && noEmail.has(user.id)
          ? OPTED_OUT
          : (phoneMissing(user.id, channel) ?? phoneSkipReason(channel, user.phone) ?? undefined);
      return {
        tenantId: message.tenantId,
        messageId: message.id,
        userId: user.id,
        actorType: "TENANT_USER" as const,
        channel,
        // IN_APP: the delivery row IS the inbox item.
        status: missing ? ("SKIPPED" as const) : channel === "IN_APP" ? ("SENT" as const) : ("PENDING" as const),
        error: missing ?? null,
        sentAt: channel === "IN_APP" ? now : null,
      };
    }),
  );

  const result = await prisma.$transaction(async (tx) => {
    const claimed = await tx.notificationMessage.updateMany({ where: { id: message.id, status: "DRAFT" }, data: { status: "QUEUED" } });
    if (!claimed.count) throw new DomainError(409, "already_sent", "This notification has already been sent.");
    if (rows.length) await tx.notificationDelivery.createMany({ data: rows });
    await enqueue(tx, {
      type: NOTIFICATION_EVENT,
      tenantId: message.tenantId,
      aggregateType: "NotificationMessage",
      aggregateId: message.id,
      payload: { messageId: message.id },
      dedupeKey: `notification:${message.id}`,
    });
    return tx.notificationMessage.findUniqueOrThrow({ where: { id: message.id }, include: messageInclude });
  });
  drainSoon();
  // NOT-006: live inbox badges.
  const inboxUsers = rows.filter((r) => r.channel === "IN_APP").map((r) => r.userId);
  if (inboxUsers.length) void publishInboxChanged(message.tenantId, inboxUsers);
  return result;
}

/** Outbox subscriber: send PENDING e-mail deliveries; retry failures; settle the message status. Platform context. */
export async function deliverNotificationEmails(event: { payload: unknown }): Promise<void> {
  const { messageId } = event.payload as { messageId: string };
  const message = await prisma.notificationMessage.findUnique({ where: { id: messageId } });
  if (!message) return;
  const pending = await prisma.notificationDelivery.findMany({
    where: { messageId, status: "PENDING", channel: "EMAIL" },
    take: 1000,
  });
  if (pending.length) {
    const [tenant, users] = await Promise.all([
      prisma.tenant.findUnique({ where: { id: message.tenantId }, select: { name: true, settingsJson: true } }),
      prisma.tenantUser.findMany({
        where: { id: { in: [...new Set(pending.map((p) => p.userId))] }, tenantId: message.tenantId },
        select: { id: true, email: true, firstName: true, lastName: true, status: true },
      }),
    ]);
    const brand = tenant ? emailBrandFromTenant(tenant) : undefined;
    const moduleLabel = message.module === "FLEET" ? "Fleet" : "Station";
    const byId = new Map(users.map((u) => [u.id, u]));
    for (const d of pending) {
      const user = byId.get(d.userId);
      if (!user || user.status !== "ACTIVE") {
        await prisma.notificationDelivery.updateMany({ where: { id: d.id, status: "PENDING" }, data: { status: "SKIPPED", error: "Recipient is no longer active." } });
        continue;
      }
      try {
        await sendEmail({
          to: user.email,
          subject: message.title,
          html: notificationEmail({
            name: [user.firstName, user.lastName].filter(Boolean).join(" ") || user.email,
            title: message.title,
            body: message.body,
            moduleLabel,
            brand,
          }),
          text: message.body,
        });
        await prisma.notificationDelivery.updateMany({ where: { id: d.id, status: "PENDING" }, data: { status: "SENT", sentAt: new Date(), error: null, attempts: { increment: 1 } } });
      } catch (err) {
        const attempts = d.attempts + 1;
        await prisma.notificationDelivery.updateMany({
          where: { id: d.id, status: "PENDING" },
          data: { attempts, error: err instanceof Error ? err.message.slice(0, 500) : "Delivery failed.", ...(attempts >= MAX_DELIVERY_ATTEMPTS ? { status: "FAILED" } : {}) },
        });
        logger.warn({ err, deliveryId: d.id, attempts, messageId }, "notification_delivery_failed");
      }
    }
  }
  const stillPending = await prisma.notificationDelivery.count({ where: { messageId, status: "PENDING", channel: "EMAIL" } });
  if (stillPending) throw new Error(`${stillPending} deliveries will be retried`);
  // NOT-004: phone deliveries settle in their own subscriber; the last one to finish settles the message.
  if ((await prisma.notificationDelivery.count({ where: { messageId, status: "PENDING" } })) === 0) await settleMessageStatus(messageId);
}

/** Outbox subscriber: one Expo push for the IN_APP audience (best effort; never retried to avoid duplicate pushes). */
export async function pushNotificationMessage(event: { payload: unknown }): Promise<void> {
  const { messageId } = event.payload as { messageId: string };
  const message = await prisma.notificationMessage.findUnique({ where: { id: messageId } });
  if (!message) return;
  const inApp = await prisma.notificationDelivery.findMany({ where: { messageId, channel: "IN_APP", status: "SENT" }, select: { userId: true } });
  if (!inApp.length) return;
  const users = await prisma.tenantUser.findMany({
    where: { id: { in: inApp.map((d) => d.userId) }, tenantId: message.tenantId },
    select: { expoPushTokens: true, notificationPrefs: true },
  });
  // NOT-003: per-category push choice and quiet hours (announcements wait; alerts still push).
  const category = categoryOf(message);
  const now = new Date();
  const tokens = Array.from(
    new Set(users.filter((u) => wantsPush(readPrefs(u.notificationPrefs), category, now, PUSH_TZ)).flatMap((u) => u.expoPushTokens).filter(Boolean)),
  );
  if (!tokens.length) return;
  try {
    await sendPushNotification(tokens, message.title, message.body, { type: "inbox", messageId: message.id, module: message.module });
  } catch (err) {
    logger.error({ err, messageId }, "notification_push_failed");
  }
}

/** SENT when every attempted delivery succeeded, PARTIAL when some failed, FAILED when none succeeded. */
export async function settleMessageStatus(messageId: string) {
  const counts = await prisma.notificationDelivery.groupBy({ by: ["status"], where: { messageId }, _count: { _all: true } });
  const n = (s: string) => counts.find((c) => c.status === s)?._count._all ?? 0;
  const sent = n("SENT");
  const failed = n("FAILED");
  const status = failed === 0 ? (sent > 0 || n("SKIPPED") === 0 ? "SENT" : "FAILED") : sent > 0 ? "PARTIAL" : "FAILED";
  await prisma.notificationMessage.updateMany({ where: { id: messageId, status: "QUEUED" }, data: { status, sentAt: new Date() } });
  return status;
}
