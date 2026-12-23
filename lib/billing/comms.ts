import { prisma } from "@/lib/db/client";
import { sendEmail } from "@/lib/email/send";
import { notificationEmail } from "@/lib/email/templates";
import { urls } from "@/lib/hosts";
import { formatNaira } from "./money";
import { enqueue } from "@/lib/outbox";
import { parseTenantSettings } from "@/lib/tenant/settings";
import { renderWithFallback } from "@/lib/comms/templates";
import { BILLING_VARIABLES, billingStarter, billingTemplateKey, type BillingTemplateKind } from "@/lib/comms/catalogue";
import { renderTemplate } from "@/lib/shared/message-template";
import { formatDaysLeft, formatTemplateDate } from "@/lib/comms/locale-format";

/**
 * BIL-013: lifecycle messages (email for now; WhatsApp/in-app via the
 * notification outbox later). Texts are plain and short; every message
 * says what happened, what it means, and the one action to take.
 * CON-007: the kinds are listed once, in the template catalogue.
 */
export type BillingNotice = BillingTemplateKind;

export type NoticeContext = {
  tenantName: string;
  billingUrl: string;
  planName?: string;
  amountKobo?: bigint;
  invoiceNumber?: string | null;
  date?: Date | null;
  daysLeft?: number;
  /** BIL-011/013: link for the notice's one action (e.g. the export download). */
  actionUrl?: string | null;
};

const d = (x?: Date | null) => (x ? x.toDateString() : "");

export function billingMessage(kind: BillingNotice, c: NoticeContext): { subject: string; title: string; body: string } {
  const amount = c.amountKobo !== undefined ? formatNaira(c.amountKobo) : "";
  switch (kind) {
    case "trial_reminder":
      return {
        subject: `Your OpsTrack trial ends in ${c.daysLeft} day${c.daysLeft === 1 ? "" : "s"}`,
        title: `${c.daysLeft} day${c.daysLeft === 1 ? "" : "s"} left in your trial`,
        body: `The free trial for ${c.tenantName} ends on ${d(c.date)}.\nChoose a plan to keep working without interruption: ${c.billingUrl}`,
      };
    case "trial_expired":
      return {
        subject: "Your OpsTrack trial has ended",
        title: "Trial ended: your data is safe",
        body: `The trial for ${c.tenantName} has ended, so the workspace is read-only.\nChoose a plan to continue where you left off: ${c.billingUrl}`,
      };
    case "renewal_invoice":
      return {
        subject: `OpsTrack invoice ${c.invoiceNumber ?? ""}: ${amount} due ${d(c.date)}`,
        title: `Renewal invoice ${c.invoiceNumber ?? ""}`,
        body: `Your ${c.planName ?? "OpsTrack"} subscription for ${c.tenantName} renews on ${d(c.date)}. Amount due: ${amount}.\nPay by transfer or card, or keep credit on your account to pay automatically: ${c.billingUrl}`,
      };
    case "payment_received":
      return {
        subject: `Payment received: ${amount}`,
        title: "Thank you, payment received",
        body: `We received ${amount} for ${c.tenantName}${c.invoiceNumber ? ` (invoice ${c.invoiceNumber})` : ""}.\nYour receipt is in Billing: ${c.billingUrl}`,
      };
    case "past_due":
      return {
        subject: "Your OpsTrack renewal is overdue",
        title: "Payment overdue",
        body: `The renewal for ${c.tenantName} is unpaid. Everything keeps working until ${d(c.date)}; after that the workspace becomes read-only.\nPay now: ${c.billingUrl}`,
      };
    case "suspended":
      return {
        subject: "Your OpsTrack workspace is read-only",
        title: "Workspace suspended for non-payment",
        body: `${c.tenantName} is now read-only because the renewal is unpaid. Forecourt capture stays open for 48 hours.\nPay the open invoice to restore full access immediately: ${c.billingUrl}`,
      };
    case "cancelled":
      return {
        subject: "Your OpsTrack subscription has ended",
        title: "Subscription ended",
        body: `The subscription for ${c.tenantName} has ended. You can still export your data or resubscribe at any time: ${c.billingUrl}`,
      };
    default: {
      // BIL-013: newer kinds keep their built-in words only in the template catalogue.
      const r = renderTemplate("EMAIL", BILLING_VARIABLES, billingStarter(kind).email, billingTemplateData(c), { lenient: true });
      return { subject: r.subject ?? r.title ?? "OpsTrack", title: r.title ?? "", body: r.body };
    }
  }
}

/**
 * CON-007: the values a billing template can use. English is formatted the way
 * the built-in text formats it; Hausa, Yoruba and Igbo get their own date and
 * day words (lib/comms/locale-format.ts).
 */
export function billingTemplateData(c: NoticeContext, locale = "en"): Record<string, string> {
  return {
    tenantName: c.tenantName,
    billingUrl: c.billingUrl,
    planName: c.planName ?? "OpsTrack",
    amount: c.amountKobo !== undefined ? formatNaira(c.amountKobo) : "",
    invoiceNumber: c.invoiceNumber ?? "",
    date: formatTemplateDate(c.date, locale),
    daysLeft: c.daysLeft === undefined ? "" : String(c.daysLeft),
    daysLeftText: formatDaysLeft(c.daysLeft, locale),
    actionUrl: c.actionUrl ?? "",
  };
}

/**
 * CON-007: the e-mail and in-app words for a notice. A published template (in
 * the workspace's language, else English) wins; with none, or if it fails to
 * render, the built-in `billingMessage` text goes out.
 */
export async function billingMessages(kind: BillingNotice, c: NoticeContext, locale = "en") {
  // Values follow the language of the version actually used (English when the workspace's language has none live).
  const data = (used: string) => billingTemplateData(c, used);
  const fallback = () => billingMessage(kind, c);
  const key = billingTemplateKey(kind);
  const [email, inApp] = await Promise.all([renderWithFallback(key, "EMAIL", locale, data, fallback), renderWithFallback(key, "IN_APP", locale, data, fallback)]);
  return { email, inApp };
}

export function billingUrlFor(slug: string): string {
  return urls.tenant(slug, "/admin/workspace/billing");
}

/* ---------------- ARCH-005: reliable delivery through the outbox ---------------- */

export const BILLING_NOTICE_EVENT = "billing.notice";

type NoticePayload = {
  kind: BillingNotice;
  ctx: { planName?: string; amountKobo?: string; invoiceNumber?: string | null; date?: string | null; daysLeft?: number; actionUrl?: string | null };
};

/** Enqueue inside the transaction that caused the notice. `dedupeKey` = one e-mail per fact. Returns 1 when queued, 0 when it already was. */
export async function enqueueBillingNotice(
  db: Parameters<typeof enqueue>[0],
  tenantId: string,
  kind: BillingNotice,
  ctx: Omit<NoticeContext, "tenantName" | "billingUrl">,
  dedupeKey: string,
): Promise<number> {
  const payload: NoticePayload = {
    kind,
    ctx: {
      planName: ctx.planName,
      amountKobo: ctx.amountKobo === undefined ? undefined : ctx.amountKobo.toString(),
      invoiceNumber: ctx.invoiceNumber ?? null,
      date: ctx.date ? ctx.date.toISOString() : null,
      daysLeft: ctx.daysLeft,
      actionUrl: ctx.actionUrl ?? null,
    },
  };
  return enqueue(db, { type: BILLING_NOTICE_EVENT, tenantId, aggregateType: "Tenant", aggregateId: tenantId, payload, dedupeKey: `billing:${dedupeKey}` });
}

/**
 * Outbox subscriber: e-mail each active owner once per event (per-recipient
 * idempotency in ProcessedEvent, so a retry after a partial failure does not
 * re-send to owners who already got it). Throws when any send fails.
 */
export async function deliverBillingNotice(event: { id: string; tenantId: string | null; payload: unknown }): Promise<void> {
  if (!event.tenantId) return;
  const p = event.payload as NoticePayload;
  const tenant = await prisma.tenant.findUnique({ where: { id: event.tenantId }, select: { name: true, slug: true, activeModules: true, settingsJson: true } });
  if (!tenant) return;
  const owners = await prisma.tenantUser.findMany({
    where: { tenantId: event.tenantId, isOwner: true, status: "ACTIVE" },
    select: { id: true, email: true, firstName: true },
  });
  const { email: msg, inApp } = await billingMessages(p.kind, {
    tenantName: tenant.name,
    billingUrl: billingUrlFor(tenant.slug),
    planName: p.ctx.planName,
    amountKobo: p.ctx.amountKobo === undefined ? undefined : BigInt(p.ctx.amountKobo),
    invoiceNumber: p.ctx.invoiceNumber,
    date: p.ctx.date ? new Date(p.ctx.date) : null,
    daysLeft: p.ctx.daysLeft,
    actionUrl: p.ctx.actionUrl ?? null,
  }, parseTenantSettings(tenant.settingsJson).locale);
  // BIL-013: the same notice in the owners' in-app inbox (once per event).
  await deliverInAppOnce(event.id, event.tenantId, tenant.activeModules, owners.map((o) => o.id), inApp);

  let failed: unknown = null;
  for (const o of owners) {
    const subscriber = `email:${o.email.toLowerCase()}`;
    const done = await prisma.processedEvent.findUnique({ where: { eventId_subscriber: { eventId: event.id, subscriber } } });
    if (done) continue;
    try {
      await sendEmail({
        to: o.email,
        subject: msg.subject,
        html: notificationEmail({ name: o.firstName, title: msg.title, body: msg.body, moduleLabel: "Billing" }),
      });
      await prisma.processedEvent.createMany({ data: [{ eventId: event.id, subscriber }], skipDuplicates: true });
    } catch (err) {
      failed = err;
    }
  }
  if (failed) throw failed;
}

const IN_APP_SUBSCRIBER = "in_app";

async function deliverInAppOnce(eventId: string, tenantId: string, modules: string[], ownerIds: string[], msg: { title: string; body: string }) {
  if (!ownerIds.length) return;
  const done = await prisma.processedEvent.findUnique({ where: { eventId_subscriber: { eventId, subscriber: IN_APP_SUBSCRIBER } } });
  if (done) return;
  const now = new Date();
  await prisma.$transaction(async (tx) => {
    const message = await tx.notificationMessage.create({
      data: {
        tenantId,
        module: modules.includes("FLEET") ? "FLEET" : "STATION",
        title: msg.title,
        body: msg.body,
        channels: ["IN_APP"],
        audienceType: "USERS",
        audienceIds: ownerIds,
        audienceActorType: "TENANT_USER",
        createdById: null, // system notice
        status: "SENT",
        sentAt: now,
      },
    });
    await tx.notificationDelivery.createMany({
      data: ownerIds.map((userId) => ({ tenantId, messageId: message.id, userId, actorType: "TENANT_USER" as const, channel: "IN_APP" as const, status: "SENT" as const, sentAt: now })),
    });
    await tx.processedEvent.createMany({ data: [{ eventId, subscriber: IN_APP_SUBSCRIBER }], skipDuplicates: true });
  });
}
