import { prisma } from "@/lib/db/client";
import { logger } from "@/lib/logger";
import type { YusrClient } from "@/lib/payments/yusr/client";
import { platformYusr } from "@/lib/payments/yusr/client";
import { invalidateTenantAccess } from "./access";
import { parseItems } from "./activation";
import { startInvoicePayment } from "./checkout";
import { enqueueBillingNotice } from "./comms";
import { addonUnitPrices } from "./addon-price";
import { sendBillingFollowUps } from "./follow-ups";
import { settleInvoiceFromCredit } from "./credit";
import { addInterval, type LineInput } from "./invoice-builder";
import { issueInvoice } from "./invoices";
import { tick, type BillingConfig, type SubSnapshot, type SubStatus } from "./lifecycle";
import { getBillingPolicy } from "./policy";

/**
 * BIL-008: the daily billing cycle. Every step is idempotent and driven by
 * an injected clock, so it can run hourly, be re-run after an outage, and be
 * tested with a fake clock. Call in platform context.
 */
const DAY = 86_400_000;
export const RENEWAL_LEAD_DAYS = 7;
export const RENEWAL_TXN_EXPIRES_IN = 259_200; // 72 h
const MAX_ATTEMPTS_PER_INVOICE = 12;
const BATCH = 200;

export type CycleReport = {
  renewalsIssued: number;
  settledFromCredit: number;
  paymentsOpened: number;
  transitions: Record<string, number>;
  remindersSent: number;
  reissued: number;
  /** BIL-013: reminders after the state changes (trial ended, overdue, suspended, win-back, renewal T-3/T-1). */
  followUpsSent: number;
  errors: number;
};

async function ownerPayer(tenantId: string) {
  const [tenant, owner] = await Promise.all([
    prisma.tenant.findUnique({ where: { id: tenantId }, select: { name: true } }),
    prisma.tenantUser.findFirst({ where: { tenantId, isOwner: true, status: "ACTIVE" }, select: { email: true, firstName: true, lastName: true } }),
  ]);
  if (!owner) return null;
  const person = [owner.firstName, owner.lastName].filter(Boolean).join(" ");
  return { name: (person || tenant?.name || "OpsTrack customer").slice(0, 100), email: owner.email };
}

async function logSystem(tenantId: string, action: string, targetId: string, after: object) {
  await prisma.activityLog
    .create({ data: { tenantId, actorType: "SYSTEM", actorId: "billing:cycle", action, targetType: "BillingSubscription", targetId, afterJson: after } })
    .catch((err) => logger.warn({ err, action }, "billing_activity_log_failed"));
}

/** Pay an open invoice from credit, else open a Yusr transfer (72 h). */
async function collect(invoiceId: string, tenantId: string, yusr: YusrClient | null, report: CycleReport) {
  if ((await settleInvoiceFromCredit(invoiceId)) === "settled") {
    report.settledFromCredit++;
    invalidateTenantAccess(tenantId);
    return;
  }
  if (!yusr) return;
  const payer = await ownerPayer(tenantId);
  if (!payer) return;
  try {
    await startInvoicePayment(invoiceId, payer, { expiresIn: RENEWAL_TXN_EXPIRES_IN, yusr });
    report.paymentsOpened++;
  } catch (err) {
    report.errors++;
    logger.warn({ err, invoiceId }, "billing_open_payment_failed");
  }
}

export async function generateRenewals(now: Date, yusr: YusrClient | null, report: CycleReport): Promise<void> {
  const subs = await prisma.billingSubscription.findMany({
    where: {
      status: { in: ["ACTIVE", "PAST_DUE"] },
      cancelAtPeriodEnd: false,
      currentPeriodEnd: { not: null, lte: new Date(now.getTime() + RENEWAL_LEAD_DAYS * DAY) },
    },
    include: { planVersion: { include: { plan: true } }, items: { include: { addon: true } } },
    take: BATCH,
  });
  for (const sub of subs) {
    try {
      const periodStart = sub.currentPeriodEnd!;
      const exists = await prisma.billingInvoice.findFirst({
        where: { subscriptionId: sub.id, kind: "RENEWAL", periodStart, status: { not: "VOID" } },
        select: { id: true },
      });
      if (exists) continue;
      if (sub.planVersion.plan.code === "legacy" && sub.planVersion.priceKobo === BigInt(0)) continue; // staff-managed deals

      const scheduled = sub.scheduledChange as { planVersionId?: string; items?: unknown } | null;
      const version =
        (scheduled?.planVersionId &&
          (await prisma.billingPlanVersion.findUnique({ where: { id: scheduled.planVersionId }, include: { plan: true } }))) ||
        sub.planVersion;
      const itemSet = parseItems(scheduled?.items) ?? sub.items.map((i) => ({ addonId: i.addonId, quantity: i.quantity }));
      const addons = itemSet.length
        ? await prisma.billingAddon.findMany({ where: { id: { in: itemSet.map((i) => i.addonId) } } })
        : [];
      // Q6: a period that starts while an add-on price notice runs keeps the old price.
      const unitPrices = await addonUnitPrices(prisma, sub.tenantId, addons, periodStart);
      const lines: LineInput[] = [
        { kind: "PLAN", description: `${version.plan.name} (${version.interval === "YEAR" ? "yearly" : "monthly"})`, quantity: 1, unitKobo: version.priceKobo },
        ...itemSet
          .filter((i) => i.quantity > 0)
          .map((i) => {
            const a = addons.find((x) => x.id === i.addonId);
            return { kind: "ADDON" as const, description: a?.name ?? "Add-on", quantity: i.quantity, unitKobo: unitPrices.get(i.addonId) ?? a?.unitPriceKobo ?? BigInt(0) };
          }),
      ];
      const invoice = await issueInvoice(
        {
          tenantId: sub.tenantId,
          subscriptionId: sub.id,
          kind: "RENEWAL",
          planVersionId: version.id,
          items: itemSet,
          lines,
          periodStart,
          periodEnd: addInterval(periodStart, version.interval),
          dueAt: periodStart,
        },
        now,
      );
      report.renewalsIssued++;
      if (invoice.status === "OPEN") {
        await collect(invoice.id, sub.tenantId, yusr, report);
        const fresh = await prisma.billingInvoice.findUnique({ where: { id: invoice.id }, select: { status: true } });
        if (fresh?.status === "OPEN") {
          await enqueueBillingNotice(
            prisma,
            sub.tenantId,
            "renewal_invoice",
            { planName: version.plan.name, amountKobo: invoice.totalKobo, invoiceNumber: invoice.number, date: periodStart },
            `renewal_invoice:${invoice.id}`,
          );
        }
      }
    } catch (err) {
      report.errors++;
      logger.error({ err, subscriptionId: sub.id }, "billing_renewal_failed");
    }
  }
}

const NOTICE_FOR: Partial<Record<SubStatus, "trial_expired" | "past_due" | "suspended" | "cancelled">> = {
  TRIAL_EXPIRED: "trial_expired",
  PAST_DUE: "past_due",
  SUSPENDED: "suspended",
  CANCELLED: "cancelled",
};

export async function transitionStates(now: Date, cfg: BillingConfig, report: CycleReport): Promise<void> {
  const subs = await prisma.billingSubscription.findMany({
    where: {
      OR: [
        { status: "TRIALING", trialEndsAt: { lte: now } },
        { status: "TRIAL_EXPIRED" },
        { status: "ACTIVE", currentPeriodEnd: { lte: now } },
        { status: "PAST_DUE" },
        { status: "SUSPENDED" },
      ],
    },
    take: BATCH,
  });
  for (const candidate of subs) {
    try {
      let sub = candidate;
      // Credit may have arrived since the renewal was issued: settle before going past due.
      if (sub.status === "ACTIVE" || sub.status === "PAST_DUE" || sub.status === "SUSPENDED") {
        const open = await prisma.billingInvoice.findFirst({
          where: { subscriptionId: sub.id, kind: "RENEWAL", status: "OPEN" },
          orderBy: { periodStart: "asc" },
          select: { id: true },
        });
        if (open && (await settleInvoiceFromCredit(open.id)) === "settled") {
          report.settledFromCredit++;
          invalidateTenantAccess(sub.tenantId);
          continue;
        }
        // The settle attempt row-locks (and touches) the subscription: re-read it.
        if (open) sub = (await prisma.billingSubscription.findUnique({ where: { id: sub.id } })) ?? sub;
      }
      let cur: SubSnapshot = { ...sub, status: sub.status as SubStatus };
      let cancelledAt: Date | undefined;
      const path: string[] = [];
      for (let r = tick(cur, now, cfg), guard = 0; r && guard < 6; r = tick(cur, now, cfg), guard++) {
        path.push(r.status);
        cur = { ...cur, status: r.status, graceEndsAt: r.graceEndsAt === undefined ? cur.graceEndsAt : r.graceEndsAt };
        if (r.cancelledAt) cancelledAt = r.cancelledAt;
      }
      if (!path.length) continue;
      // Optimistic: only move if nobody (a payment) changed the row meanwhile.
      const notice = NOTICE_FOR[cur.status];
      // State change and its notice commit together (ARCH-005).
      const moved = await prisma.$transaction(async (tx) => {
        const m = await tx.billingSubscription.updateMany({
          where: { id: sub.id, status: sub.status, updatedAt: sub.updatedAt },
          data: { status: cur.status, graceEndsAt: cur.graceEndsAt, ...(cancelledAt ? { cancelledAt, cancelAtPeriodEnd: false } : {}) },
        });
        if (m.count && notice) {
          await enqueueBillingNotice(tx, sub.tenantId, notice, { date: cur.graceEndsAt }, `${notice}:${sub.id}:${sub.updatedAt.toISOString()}`);
        }
        return m;
      });
      if (!moved.count) continue;
      invalidateTenantAccess(sub.tenantId);
      report.transitions[`${sub.status}->${cur.status}`] = (report.transitions[`${sub.status}->${cur.status}`] ?? 0) + 1;
      await logSystem(sub.tenantId, "billing.subscription.transition", sub.id, { from: sub.status, to: cur.status, path });
    } catch (err) {
      report.errors++;
      logger.error({ err, subscriptionId: candidate.id }, "billing_transition_failed");
    }
  }
}

/** T-7/T-3/T-1 trial reminders, each sent once (deduplicated through the activity log). */
export async function sendTrialReminders(now: Date, report: CycleReport): Promise<void> {
  for (const days of [7, 3, 1]) {
    const from = new Date(now.getTime() + (days - 1) * DAY);
    const to = new Date(now.getTime() + days * DAY);
    const subs = await prisma.billingSubscription.findMany({
      where: { status: "TRIALING", trialEndsAt: { gt: from, lte: to } },
      select: { id: true, tenantId: true, trialEndsAt: true },
      take: BATCH,
    });
    for (const s of subs) {
      const action = `billing.trial_reminder.T${days}`;
      const sent = await prisma.activityLog.findFirst({ where: { tenantId: s.tenantId, action, targetId: s.id }, select: { id: true } });
      if (sent) continue;
      await logSystem(s.tenantId, action, s.id, { trialEndsAt: s.trialEndsAt });
      await enqueueBillingNotice(prisma, s.tenantId, "trial_reminder", { daysLeft: days, date: s.trialEndsAt }, `trial_reminder:T${days}:${s.id}:${s.trialEndsAt?.toISOString()}`);
      report.remindersSent++;
    }
  }
}

/** Re-open payment for renewal invoices whose transfer window expired. */
export async function reissueExpired(now: Date, yusr: YusrClient | null, report: CycleReport): Promise<void> {
  if (!yusr) return;
  const invoices = await prisma.billingInvoice.findMany({
    where: {
      kind: "RENEWAL",
      status: { in: ["OPEN", "PARTIALLY_PAID"] },
      subscription: { status: { in: ["ACTIVE", "PAST_DUE", "SUSPENDED"] } },
    },
    select: { id: true, tenantId: true, attempts: { orderBy: { attempt: "desc" }, take: 1, select: { attempt: true, status: true, expiresAt: true } } },
    take: BATCH,
  });
  for (const inv of invoices) {
    const last = inv.attempts[0];
    const expired = !last || last.status === "EXPIRED" || last.status === "FAILED" || (last.status === "PENDING" && !!last.expiresAt && last.expiresAt <= now);
    if (!expired || (last && last.attempt >= MAX_ATTEMPTS_PER_INVOICE)) continue;
    const payer = await ownerPayer(inv.tenantId);
    if (!payer) continue;
    try {
      await startInvoicePayment(inv.id, payer, { expiresIn: RENEWAL_TXN_EXPIRES_IN, yusr, now });
      report.reissued++;
    } catch (err) {
      report.errors++;
      logger.warn({ err, invoiceId: inv.id }, "billing_reissue_failed");
    }
  }
}

export async function runBillingCycle(now = new Date(), deps: { yusr?: YusrClient | null; config?: BillingConfig } = {}): Promise<CycleReport> {
  const yusr = deps.yusr === undefined ? platformYusr() : deps.yusr;
  const cfg = deps.config ?? (await getBillingPolicy());
  const report: CycleReport = { renewalsIssued: 0, settledFromCredit: 0, paymentsOpened: 0, transitions: {}, remindersSent: 0, reissued: 0, followUpsSent: 0, errors: 0 };
  await generateRenewals(now, yusr, report);
  await transitionStates(now, cfg, report);
  await sendTrialReminders(now, report);
  await reissueExpired(now, yusr, report);
  await sendBillingFollowUps(now, report);
  logger.info({ report }, "billing_cycle_done");
  return report;
}
