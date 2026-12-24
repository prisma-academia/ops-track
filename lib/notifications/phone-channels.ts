import { prisma } from "@/lib/db/client";
import { logger } from "@/lib/logger";
import { isFeatureEnabled } from "@/lib/ops/flags";
import { WhatsAppSendError, toWhatsAppNumber, whatsappAdapter, type WhatsAppAdapter } from "@/lib/comms/whatsapp";
import { SmsSendError, smsAdapter, smsText, type SmsAdapter } from "@/lib/comms/sms";
import type { NotificationChannel } from "@/lib/generated/prisma/client";
import { categoryOf } from "./preferences";

/**
 * NOT-004: the phone channels of the notification pipeline (NOT-001).
 * `MESSAGE` deliveries go out by WhatsApp through the WhatsApp adapter
 * (Evolution API for the pilot, D-08) and `SMS` deliveries through the SMS
 * adapter. Same rules as e-mail: each PENDING row is claimed by its status,
 * retried with backoff up to 5 attempts, a refusal the provider will repeat
 * fails at once, and the provider's message id is kept so delivery receipts
 * (webhooks) can mark the row delivered or failed.
 */

export const PHONE_CHANNELS: NotificationChannel[] = ["SMS", "MESSAGE"];
const MAX_ATTEMPTS = 5;
export const NO_PHONE = "No mobile number on the user.";
export const BAD_PHONE = "The mobile number on the user can't be used.";
export const WHATSAPP_OFF = "WhatsApp sending is switched off.";

/** Why a phone delivery can't be attempted (null = it can), checked when the message is queued. */
export function phoneSkipReason(channel: NotificationChannel, phone: string | null | undefined): string | null {
  if (channel === "SMS" && !smsAdapter()) return "SMS provider is not configured.";
  if (channel === "MESSAGE" && !whatsappAdapter()) return "WhatsApp provider is not configured.";
  if (!PHONE_CHANNELS.includes(channel)) return null;
  if (!phone?.trim()) return NO_PHONE;
  if (!toWhatsAppNumber(phone)) return BAD_PHONE;
  return null;
}

/** WhatsApp text: the title in bold, then the body (WhatsApp keeps line breaks). */
export function whatsappText(title: string, body: string): string {
  return `*${title.trim()}*\n\n${body.trim()}`.slice(0, 4000);
}

type Senders = { sms: SmsAdapter | null; whatsapp: WhatsAppAdapter | null; whatsappOn: boolean };

/** Outbox subscriber: send PENDING SMS and WhatsApp deliveries of one message. Platform context. */
export async function deliverNotificationPhones(event: { payload: unknown }): Promise<void> {
  const { messageId } = event.payload as { messageId: string };
  const message = await prisma.notificationMessage.findUnique({ where: { id: messageId } });
  if (!message) return;
  const pending = await prisma.notificationDelivery.findMany({
    where: { messageId, status: "PENDING", channel: { in: PHONE_CHANNELS } },
    take: 1000,
  });
  if (pending.length) {
    const senders: Senders = {
      sms: smsAdapter(),
      whatsapp: whatsappAdapter(),
      whatsappOn: pending.some((p) => p.channel === "MESSAGE") ? await isFeatureEnabled(null, "whatsapp") : true,
    };
    const users = await prisma.tenantUser.findMany({
      where: { id: { in: [...new Set(pending.map((p) => p.userId))] }, tenantId: message.tenantId },
      select: { id: true, phone: true, status: true },
    });
    const byId = new Map(users.map((u) => [u.id, u]));
    for (const d of pending) {
      await sendOne(d, byId.get(d.userId), message, senders);
    }
  }
  const stillPending = await prisma.notificationDelivery.count({ where: { messageId, status: "PENDING", channel: { in: PHONE_CHANNELS } } });
  if (stillPending) throw new Error(`${stillPending} phone deliveries will be retried`);
  const { settleMessageStatus } = await import("./dispatch");
  if ((await prisma.notificationDelivery.count({ where: { messageId, status: "PENDING" } })) === 0) await settleMessageStatus(messageId);
}

async function sendOne(
  d: { id: string; channel: NotificationChannel; attempts: number },
  user: { phone: string | null; status: string } | undefined,
  message: { id: string; title: string; body: string; createdById: string | null },
  senders: Senders,
) {
  const skip = (error: string) => prisma.notificationDelivery.updateMany({ where: { id: d.id, status: "PENDING" }, data: { status: "SKIPPED", error } });
  if (!user || user.status !== "ACTIVE") return skip("Recipient is no longer active.");
  const to = toWhatsAppNumber(user.phone);
  if (!to) return skip(user.phone ? BAD_PHONE : NO_PHONE);
  const adapter = d.channel === "SMS" ? senders.sms : senders.whatsapp;
  if (!adapter) return skip(d.channel === "SMS" ? "SMS provider is not configured." : "WhatsApp provider is not configured.");
  if (d.channel === "MESSAGE" && !senders.whatsappOn) return skip(WHATSAPP_OFF);
  try {
    const text = d.channel === "SMS" ? smsText(message.title, message.body) : whatsappText(message.title, message.body);
    // Termii routes: system alerts on "dnd" (reaches DND numbers), announcements on "generic".
    const { providerMessageId } = d.channel === "SMS" ? await (adapter as SmsAdapter).sendText(to, text, { channel: categoryOf(message) === "alerts" ? "dnd" : "generic" }) : await adapter.sendText(to, text);
    await prisma.notificationDelivery.updateMany({
      where: { id: d.id, status: "PENDING" },
      data: { status: "SENT", sentAt: new Date(), error: null, attempts: { increment: 1 }, providerMessageId },
    });
  } catch (err) {
    const attempts = d.attempts + 1;
    const final = attempts >= MAX_ATTEMPTS || ((err instanceof SmsSendError || err instanceof WhatsAppSendError) && !err.retryable);
    await prisma.notificationDelivery.updateMany({
      where: { id: d.id, status: "PENDING" },
      data: { attempts, error: err instanceof Error ? err.message.slice(0, 500) : "Delivery failed.", ...(final ? { status: "FAILED" } : {}) },
    });
    logger.warn({ err, deliveryId: d.id, channel: d.channel, attempts, messageId: message.id }, "notification_phone_delivery_failed");
  }
}

export type PhoneReceipt = { providerMessageId: string; status: "DELIVERED" | "READ" | "FAILED"; at: Date };

/**
 * Delivery receipts for notification deliveries (WhatsApp or SMS webhooks).
 * Delivered/read set `deliveredAt` once; a failure turns a SENT row FAILED
 * and the message's status is worked out again. Unknown ids are ignored.
 * Platform context. Returns the number of rows changed.
 */
export async function applyNotificationReceipts(channel: "SMS" | "MESSAGE", receipts: PhoneReceipt[]): Promise<number> {
  let changed = 0;
  const messages = new Set<string>();
  for (const r of receipts) {
    const where = { providerMessageId: r.providerMessageId, channel };
    if (r.status === "FAILED") {
      const rows = await prisma.notificationDelivery.findMany({ where: { ...where, status: "SENT" }, select: { id: true, messageId: true }, take: 5 });
      if (!rows.length) continue;
      const n = await prisma.notificationDelivery.updateMany({
        where: { id: { in: rows.map((x) => x.id) }, status: "SENT" },
        data: { status: "FAILED", error: channel === "SMS" ? "The SMS provider reported the message as not delivered." : "WhatsApp reported the message as not delivered." },
      });
      changed += n.count;
      rows.forEach((x) => messages.add(x.messageId));
    } else {
      changed += (await prisma.notificationDelivery.updateMany({ where: { ...where, status: "SENT", deliveredAt: null }, data: { deliveredAt: r.at } })).count;
    }
  }
  for (const id of messages) await resettleMessage(id);
  return changed;
}

/** A settled message whose deliveries changed after the fact (a late failure receipt). */
async function resettleMessage(messageId: string) {
  const counts = await prisma.notificationDelivery.groupBy({ by: ["status"], where: { messageId }, _count: { _all: true } });
  const n = (s: string) => counts.find((c) => c.status === s)?._count._all ?? 0;
  if (n("PENDING")) return;
  const status = n("FAILED") === 0 ? "SENT" : n("SENT") > 0 ? "PARTIAL" : "FAILED";
  await prisma.notificationMessage.updateMany({ where: { id: messageId, status: { in: ["SENT", "PARTIAL", "FAILED"] } }, data: { status } });
}

/** For the console health page: which phone providers this server has. */
export function phoneProviders(): { sms: string | null; whatsapp: string | null } {
  return { sms: smsAdapter()?.name ?? null, whatsapp: whatsappAdapter()?.name ?? null };
}

/**
 * NOT-004: keep the provider's own status text ("DND Active on Phone Number",
 * "Message Sent", "Delivered") on the SMS deliveries it is about, so staff
 * can see why a message did not arrive. Final outcomes still go through
 * `applyNotificationReceipts`. Platform context. Returns rows changed.
 */
export async function recordSmsProviderStatus(reports: Array<{ messageId: string; status: string }>): Promise<number> {
  let changed = 0;
  for (const r of reports) {
    changed += (await prisma.notificationDelivery.updateMany({ where: { providerMessageId: r.messageId, channel: "SMS" }, data: { providerStatus: r.status.slice(0, 60) } })).count;
  }
  return changed;
}
