import { prisma } from "@/lib/db/client";
import { logger } from "@/lib/logger";
import { sendEmail } from "@/lib/email/send";
import { notificationEmail } from "@/lib/email/templates";
import { sendPushNotification } from "@/lib/notifications";
import { readPrefs, wantsEmail, wantsPush } from "@/lib/notifications/preferences";
import { isFeatureEnabled } from "@/lib/ops/flags";
import { TemplateRenderError } from "@/lib/shared/message-template";
import {
  MAX_BROADCAST_ATTEMPTS,
  QUIET_HELD_CHANNELS,
  THROTTLED_CHANNELS,
  inBroadcastQuietHours,
  parseBroadcastAudience,
  retryDelayMs,
  settledStatus,
  type BroadcastChannel,
} from "@/lib/shared/broadcast";
import { campaignData, campaignStats, loadCampaignTemplates, recipientData, renderFor, resolveBroadcastAudience, type LoadedTemplate, type Recipient, type RecipientTenant } from "./broadcasts";
import { WhatsAppSendError, toWhatsAppNumber, whatsappAdapter, type WhatsAppReceipt } from "./whatsapp";
import { SmsSendError, smsAdapter, type SmsReceipt } from "./sms";
import { publishInboxChanged } from "@/lib/notifications/live";
import type { CommsCampaign, CommsMessage } from "@/lib/generated/prisma/client";

/**
 * CON-006: the broadcast queue, run every minute by the `comms-broadcasts` job
 * (platform context). Each run:
 *   1. marks messages a crashed run left half-sent as FAILED (never re-sent, so nobody gets it twice);
 *   2. starts scheduled campaigns that are due;
 *   3. writes the recipient rows of campaigns that started (resumable);
 *   4. sends: all due in-app messages, and up to `ratePerMinute` e-mails /
 *      WhatsApp / pushes per campaign (WhatsApp and push wait in quiet hours,
 *      WhatsApp waits while its kill switch is off);
 *   5. settles campaigns with nothing left to send: SENT / PARTIAL / FAILED.
 * Every message is claimed (PENDING → SENDING) before it is sent, so two runs
 * that overlap cannot send the same message twice.
 */

const OPTED_OUT = "Turned off by the recipient.";
const PUSH_TZ = process.env.JOBS_TZ || "Africa/Lagos";
const INTERRUPTED_MS = 30 * 60_000;
const IN_APP_BATCH = 1000;
const MATERIALIZE_CHUNK = 1000;
const CAMPAIGNS_PER_RUN = 20;
const PERSONAL_QUIET_RETRY_MS = 30 * 60_000;

export type BroadcastRunReport = { interrupted: number; started: number; materialized: number; sent: number; failed: number; skipped: number; deferred: number; settled: number };

export async function runBroadcasts(now = new Date()): Promise<BroadcastRunReport> {
  const report: BroadcastRunReport = { interrupted: 0, started: 0, materialized: 0, sent: 0, failed: 0, skipped: 0, deferred: 0, settled: 0 };

  const stuck = await prisma.commsMessage.updateMany({
    where: { status: "SENDING", updatedAt: { lt: new Date(now.getTime() - INTERRUPTED_MS) } },
    data: { status: "FAILED", error: "Interrupted while sending; not retried so nobody gets it twice." },
  });
  report.interrupted = stuck.count;

  const started = await prisma.commsCampaign.updateMany({ where: { status: "SCHEDULED", scheduledAt: { lte: now } }, data: { status: "SENDING", startedAt: now } });
  report.started = started.count;

  const active = await prisma.commsCampaign.findMany({ where: { status: "SENDING" }, orderBy: { startedAt: "asc" }, take: CAMPAIGNS_PER_RUN });
  const whatsappOn = await isFeatureEnabled(null, "whatsapp");
  const quiet = inBroadcastQuietHours(now);

  for (const campaign of active) {
    try {
      if (!campaign.materializedAt) {
        report.materialized += await materialize(campaign, now);
      }
      const r = await sendBatch(campaign, now, { whatsappOn, quiet });
      report.sent += r.sent;
      report.failed += r.failed;
      report.skipped += r.skipped;
      report.deferred += r.deferred;
      if (await settleCampaign(campaign.id, now)) report.settled++;
    } catch (err) {
      // One broken campaign must not hold up the others; it is retried on the next run.
      logger.error({ err, campaignId: campaign.id }, "broadcast_run_failed");
    }
  }
  return report;
}

/* ---------------- 3. recipients ---------------- */

type Row = { campaignId: string; tenantId: string; userId: string; channel: BroadcastChannel; status: "PENDING" | "SKIPPED"; locale: string; error: string | null; nextAttemptAt: Date };

/** Why a recipient cannot get this channel, or null when they can. */
export function skipReason(channel: BroadcastChannel, user: Pick<Recipient, "email" | "phone" | "expoPushTokens" | "notificationPrefs">, whatsappConfigured: boolean, smsConfigured = !!smsAdapter()): string | null {
  const prefs = readPrefs(user.notificationPrefs);
  switch (channel) {
    case "EMAIL":
      if (!user.email) return "No e-mail address.";
      return wantsEmail(prefs, "announcements") ? null : OPTED_OUT;
    case "WHATSAPP":
      if (!whatsappConfigured) return "WhatsApp provider is not configured.";
      if (!toWhatsAppNumber(user.phone)) return "No mobile number on the user.";
      // NOT-004: only an explicit WhatsApp switch-off skips a broadcast (unset keeps the old behaviour).
      return prefs.announcements.whatsapp === false ? OPTED_OUT : null;
    case "PUSH":
      if (!user.expoPushTokens.length) return "Not signed in to the mobile app.";
      return prefs.announcements.push ? null : OPTED_OUT;
    case "IN_APP":
      return null;
    case "SMS":
      // NOT-004 follow-up: SMS broadcasts; an explicit SMS switch-off for announcements skips them.
      if (!smsConfigured) return "SMS provider is not configured.";
      if (!toWhatsAppNumber(user.phone)) return "No mobile number on the user.";
      return prefs.announcements.sms === false ? OPTED_OUT : null;
  }
}

async function materialize(campaign: CommsCampaign, now: Date): Promise<number> {
  const channels = campaign.channels as BroadcastChannel[];
  const { tenants, users } = await resolveBroadcastAudience(parseBroadcastAudience(campaign.audience));
  const localeBy = new Map(tenants.map((t) => [t.id, t.locale]));
  const whatsappConfigured = !!whatsappAdapter();
  const smsConfigured = !!smsAdapter();
  const rows: Row[] = users.flatMap((u) =>
    channels.map((channel) => {
      const reason = skipReason(channel, u, whatsappConfigured, smsConfigured);
      return { campaignId: campaign.id, tenantId: u.tenantId, userId: u.id, channel, status: reason ? ("SKIPPED" as const) : ("PENDING" as const), locale: localeBy.get(u.tenantId) ?? "en", error: reason, nextAttemptAt: now };
    }),
  );
  for (let i = 0; i < rows.length; i += MATERIALIZE_CHUNK) {
    // The unique (campaign, user, channel) makes a resumed run skip rows it already wrote.
    await prisma.commsMessage.createMany({ data: rows.slice(i, i + MATERIALIZE_CHUNK), skipDuplicates: true });
  }
  await prisma.commsCampaign.update({ where: { id: campaign.id }, data: { materializedAt: new Date(), recipientCount: users.length } });
  return rows.length;
}

/* ---------------- 4. sending ---------------- */

type BatchResult = { sent: number; failed: number; skipped: number; deferred: number };
type Ctx = { templates: Map<BroadcastChannel, LoadedTemplate>; fixed: Record<string, string>; users: Map<string, Recipient & { status: string }>; tenants: Map<string, RecipientTenant> };

async function claim(where: { campaignId: string; channel: { in: BroadcastChannel[] } }, now: Date, take: number): Promise<CommsMessage[]> {
  if (take <= 0 || !where.channel.in.length) return [];
  const due = await prisma.commsMessage.findMany({ where: { ...where, status: "PENDING", nextAttemptAt: { lte: now } }, orderBy: { createdAt: "asc" }, take, select: { id: true } });
  if (!due.length) return [];
  // Only the rows this run flipped are returned, so an overlapping run never gets the same ones.
  return prisma.commsMessage.updateManyAndReturn({ where: { id: { in: due.map((d) => d.id) }, status: "PENDING" }, data: { status: "SENDING" } });
}

async function loadCtx(campaign: CommsCampaign, msgs: CommsMessage[]): Promise<Ctx> {
  const [templates, users, tenants] = await Promise.all([
    loadCampaignTemplates(campaign.templateKey, campaign.channels as BroadcastChannel[]),
    prisma.tenantUser.findMany({
      where: { id: { in: [...new Set(msgs.map((m) => m.userId))] } },
      select: { id: true, tenantId: true, email: true, phone: true, firstName: true, lastName: true, expoPushTokens: true, notificationPrefs: true, status: true },
    }),
    prisma.tenant.findMany({ where: { id: { in: [...new Set(msgs.map((m) => m.tenantId))] } }, select: { id: true, name: true, slug: true, activeModules: true } }),
  ]);
  return {
    templates,
    fixed: campaignData(campaign.data),
    users: new Map(users.map((u) => [u.id, u])),
    tenants: new Map(tenants.map((t) => [t.id, { id: t.id, name: t.name, slug: t.slug, locale: "en", modules: t.activeModules }])),
  };
}

const done = (id: string, data: Partial<Pick<CommsMessage, "status" | "error" | "sentAt" | "providerMessageId" | "inboxMessageId" | "attempts" | "nextAttemptAt">>) =>
  prisma.commsMessage.updateMany({ where: { id, status: "SENDING" }, data });

/** Render one message, or mark it failed and return null. */
async function render(ctx: Ctx, m: CommsMessage) {
  const user = ctx.users.get(m.userId);
  const tenant = ctx.tenants.get(m.tenantId);
  if (!user || !tenant || user.status !== "ACTIVE") {
    await done(m.id, { status: "SKIPPED", error: "Recipient is no longer active." });
    return { skipped: true as const };
  }
  const t = ctx.templates.get(m.channel as BroadcastChannel);
  if (!t) {
    await done(m.id, { status: "FAILED", error: "The template is no longer published." });
    return { failed: true as const };
  }
  try {
    return { user, tenant, msg: renderFor(t, m.channel as BroadcastChannel, m.locale, recipientData(ctx.fixed, user, tenant)) };
  } catch (err) {
    const detail = err instanceof TemplateRenderError ? `{{${err.variable}}} ${err.code === "missing_variable" ? "has no value" : "is not declared"}` : "render error";
    await done(m.id, { status: "FAILED", error: `The template could not be filled: ${detail}.` });
    return { failed: true as const };
  }
}

export async function sendBatch(campaign: CommsCampaign, now: Date, opts: { whatsappOn: boolean; quiet: boolean }): Promise<BatchResult> {
  const result: BatchResult = { sent: 0, failed: 0, skipped: 0, deferred: 0 };
  const channels = campaign.channels as BroadcastChannel[];

  // In-app is silent and cheap: not throttled, not held in quiet hours.
  const inApp = channels.includes("IN_APP") ? await claim({ campaignId: campaign.id, channel: { in: ["IN_APP"] } }, now, IN_APP_BATCH) : [];
  const external = channels.filter(
    (c) => THROTTLED_CHANNELS.includes(c) && !(campaign.respectQuietHours && opts.quiet && QUIET_HELD_CHANNELS.includes(c)) && !(c === "WHATSAPP" && !opts.whatsappOn),
  );
  const outward = await claim({ campaignId: campaign.id, channel: { in: external } }, now, campaign.ratePerMinute);
  const claimed = [...inApp, ...outward];
  if (!claimed.length) return result;
  const ctx = await loadCtx(campaign, claimed);

  await deliverInApp(ctx, inApp, now, result);

  const pushes = new Map<string, { title: string; body: string; tokens: string[]; ids: string[] }>();
  const adapter = whatsappAdapter();
  const sms = smsAdapter();
  for (const m of outward) {
    const r = await render(ctx, m);
    if ("skipped" in r) { result.skipped++; continue; }
    if ("failed" in r) { result.failed++; continue; }
    const { user, msg } = r;
    if (m.channel === "PUSH") {
      const prefs = readPrefs(user.notificationPrefs);
      if (!prefs.announcements.push || !user.expoPushTokens.length) {
        await done(m.id, { status: "SKIPPED", error: user.expoPushTokens.length ? OPTED_OUT : "Not signed in to the mobile app." });
        result.skipped++;
      } else if (!wantsPush(prefs, "announcements", now, PUSH_TZ)) {
        // The person's own quiet hours: try again later.
        await done(m.id, { status: "PENDING", nextAttemptAt: new Date(now.getTime() + PERSONAL_QUIET_RETRY_MS) });
        result.deferred++;
      } else {
        const key = `${msg.title ?? ""}\u0000${msg.body}`;
        const g = pushes.get(key) ?? { title: msg.title ?? campaign.name, body: msg.body, tokens: [], ids: [] };
        g.tokens.push(...user.expoPushTokens);
        g.ids.push(m.id);
        pushes.set(key, g);
      }
      continue;
    }
    try {
      if (m.channel === "EMAIL") {
        await sendEmail({ to: user.email, subject: msg.subject ?? campaign.name, html: notificationEmail({ name: user.firstName, title: msg.title ?? campaign.name, body: msg.body, moduleLabel: "OpsTrack" }), text: msg.body });
        await done(m.id, { status: "SENT", sentAt: new Date(), error: null, attempts: m.attempts + 1 });
      } else if (m.channel === "SMS") {
        const number = toWhatsAppNumber(user.phone);
        if (!sms || !number) {
          await done(m.id, { status: "SKIPPED", error: sms ? "No mobile number on the user." : "SMS provider is not configured." });
          result.skipped++;
          continue;
        }
        const sent = await sms.sendText(number, msg.body);
        await done(m.id, { status: "SENT", sentAt: new Date(), error: null, attempts: m.attempts + 1, providerMessageId: sent.providerMessageId });
      } else {
        const number = toWhatsAppNumber(user.phone);
        if (!adapter || !number) {
          await done(m.id, { status: "SKIPPED", error: adapter ? "No mobile number on the user." : "WhatsApp provider is not configured." });
          result.skipped++;
          continue;
        }
        const sent = await adapter.sendText(number, msg.body);
        await done(m.id, { status: "SENT", sentAt: new Date(), error: null, attempts: m.attempts + 1, providerMessageId: sent.providerMessageId });
      }
      result.sent++;
    } catch (err) {
      const attempts = m.attempts + 1;
      const final = attempts >= MAX_BROADCAST_ATTEMPTS || ((err instanceof WhatsAppSendError || err instanceof SmsSendError) && !err.retryable);
      await done(m.id, {
        status: final ? "FAILED" : "PENDING",
        attempts,
        error: err instanceof Error ? err.message.slice(0, 500) : "Delivery failed.",
        nextAttemptAt: new Date(now.getTime() + retryDelayMs(attempts)),
      });
      if (final) result.failed++;
      else result.deferred++;
      logger.warn({ err, messageId: m.id, campaignId: campaign.id, channel: m.channel, attempts }, "broadcast_send_failed");
    }
  }

  // Push: one Expo call per distinct text; best effort, never retried (a retry could buzz people twice).
  for (const g of pushes.values()) {
    try {
      await sendPushNotification([...new Set(g.tokens)], g.title, g.body, { type: "broadcast", campaignId: campaign.id });
      await prisma.commsMessage.updateMany({ where: { id: { in: g.ids }, status: "SENDING" }, data: { status: "SENT", sentAt: new Date(), attempts: { increment: 1 } } });
      result.sent += g.ids.length;
    } catch (err) {
      await prisma.commsMessage.updateMany({ where: { id: { in: g.ids }, status: "SENDING" }, data: { status: "FAILED", error: "Push service refused the batch.", attempts: { increment: 1 } } });
      result.failed += g.ids.length;
      logger.error({ err, campaignId: campaign.id }, "broadcast_push_failed");
    }
  }
  return result;
}

/** In-app: one inbox item per workspace and distinct text, with a delivery row per person. */
async function deliverInApp(ctx: Ctx, msgs: CommsMessage[], now: Date, result: BatchResult) {
  const groups = new Map<string, { tenantId: string; title: string; body: string; userIds: string[]; ids: string[] }>();
  for (const m of msgs) {
    const r = await render(ctx, m);
    if ("skipped" in r) { result.skipped++; continue; }
    if ("failed" in r) { result.failed++; continue; }
    const title = r.msg.title ?? "";
    const key = `${m.tenantId}\u0000${title}\u0000${r.msg.body}`;
    const g = groups.get(key) ?? { tenantId: m.tenantId, title, body: r.msg.body, userIds: [], ids: [] };
    g.userIds.push(m.userId);
    g.ids.push(m.id);
    groups.set(key, g);
  }
  for (const g of groups.values()) {
    const modules = ctx.tenants.get(g.tenantId)?.modules ?? [];
    await prisma.$transaction(async (tx) => {
      const inbox = await tx.notificationMessage.create({
        data: {
          tenantId: g.tenantId,
          module: modules.includes("STATION") || !modules.includes("FLEET") ? "STATION" : "FLEET",
          title: g.title,
          body: g.body,
          channels: ["IN_APP"],
          audienceType: "USERS",
          audienceIds: g.userIds,
          audienceActorType: "TENANT_USER",
          createdById: null, // from OpsTrack, not a colleague
          status: "SENT",
          sentAt: now,
        },
      });
      await tx.notificationDelivery.createMany({
        data: g.userIds.map((userId) => ({ tenantId: g.tenantId, messageId: inbox.id, userId, actorType: "TENANT_USER" as const, channel: "IN_APP" as const, status: "SENT" as const, sentAt: now })),
      });
      await tx.commsMessage.updateMany({ where: { id: { in: g.ids }, status: "SENDING" }, data: { status: "SENT", sentAt: now, inboxMessageId: inbox.id, attempts: { increment: 1 } } });
    });
    // NOT-006: live inbox badges.
    void publishInboxChanged(g.tenantId, g.userIds);
    result.sent += g.ids.length;
  }
}

/* ---------------- 5. settling ---------------- */

/** Close a sending campaign with nothing left to send; re-settle a finished one after late receipts. True when it changed. */
export async function settleCampaign(campaignId: string, now = new Date()): Promise<boolean> {
  const c = await prisma.commsCampaign.findUnique({ where: { id: campaignId }, select: { status: true, materializedAt: true } });
  if (!c || !c.materializedAt || !["SENDING", "SENT", "PARTIAL", "FAILED"].includes(c.status)) return false;
  const { total } = await campaignStats(campaignId);
  if (total.waiting > 0) return false;
  const status = settledStatus(total);
  if (status === c.status) return false;
  const r = await prisma.commsCampaign.updateMany({ where: { id: campaignId, status: c.status }, data: { status, ...(c.status === "SENDING" ? { finishedAt: now } : {}) } });
  return r.count > 0;
}

/* ---------------- WhatsApp receipts ---------------- */

/** Move WhatsApp messages forward (sent → delivered → read) or to failed. Never backwards. */
export async function applyWhatsAppReceipts(receipts: WhatsAppReceipt[]): Promise<number> {
  let changed = 0;
  const campaigns = new Set<string>();
  for (const r of receipts) {
    const where = { providerMessageId: r.providerMessageId, channel: "WHATSAPP" as const };
    let n = 0;
    if (r.status === "DELIVERED") {
      n = (await prisma.commsMessage.updateMany({ where: { ...where, status: "SENT" }, data: { status: "DELIVERED", deliveredAt: r.at } })).count;
    } else if (r.status === "READ") {
      await prisma.commsMessage.updateMany({ where: { ...where, status: "SENT" }, data: { deliveredAt: r.at } });
      n = (await prisma.commsMessage.updateMany({ where: { ...where, status: { in: ["SENT", "DELIVERED"] } }, data: { status: "READ", readAt: r.at } })).count;
    } else {
      n = (await prisma.commsMessage.updateMany({ where: { ...where, status: "SENT" }, data: { status: "FAILED", error: "WhatsApp reported the message as not delivered." } })).count;
      if (n) {
        const rows = await prisma.commsMessage.findMany({ where, select: { campaignId: true }, take: 5 });
        rows.forEach((x) => campaigns.add(x.campaignId));
      }
    }
    changed += n;
  }
  for (const id of campaigns) await settleCampaign(id);
  return changed;
}

/* ---------------- SMS receipts ---------------- */

/** NOT-004 follow-up: SMS delivery reports for broadcast messages (sent → delivered, or failed). Never backwards. */
export async function applySmsBroadcastReceipts(receipts: SmsReceipt[]): Promise<number> {
  let changed = 0;
  const campaigns = new Set<string>();
  for (const r of receipts) {
    const where = { providerMessageId: r.providerMessageId, channel: "SMS" as const };
    if (r.status === "DELIVERED") {
      changed += (await prisma.commsMessage.updateMany({ where: { ...where, status: "SENT" }, data: { status: "DELIVERED", deliveredAt: r.at } })).count;
      continue;
    }
    const n = (await prisma.commsMessage.updateMany({ where: { ...where, status: "SENT" }, data: { status: "FAILED", error: "The SMS provider reported the message as not delivered." } })).count;
    if (n) {
      const rows = await prisma.commsMessage.findMany({ where, select: { campaignId: true }, take: 5 });
      rows.forEach((x) => campaigns.add(x.campaignId));
    }
    changed += n;
  }
  for (const id of campaigns) await settleCampaign(id);
  return changed;
}
