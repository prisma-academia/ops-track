import { prisma } from "@/lib/db/client";
import { logger } from "@/lib/logger";
import { enqueueBillingNotice, type BillingNotice } from "./comms";

/**
 * BIL-013: the follow-up messages of the lifecycle (todov1/23 §1). Each one is
 * a fixed offset in days from an anchor date (negative = before it):
 *
 *   TRIAL_EXPIRED     trial end        +1, +7, +21   trial_expired_reminder
 *   ACTIVE (renewal)  invoice due      -3, -1        renewal_reminder (T-7 is the invoice itself)
 *   PAST_DUE          period end       +2, +5        past_due_reminder
 *   SUSPENDED         grace end        daily for 7 days, then weekly   suspended_reminder
 *   CANCELLED         cancelled at     +7, +30       win_back
 *   PENDING_DELETION  deletion due     -7, -1        deletion_warning
 *
 * Only the latest milestone that is due goes out, and only within
 * MAX_LATE_DAYS of its date, so a worker that was down for a week does not
 * send a burst of stale reminders. The outbox dedupe key (milestone + anchor)
 * makes every milestone go out once, however often the job runs.
 */
const DAY = 86_400_000;
export const MAX_LATE_DAYS = 2;
const BATCH = 500;

export const FOLLOW_UPS = {
  trial_expired_reminder: [1, 7, 21],
  renewal_reminder: [-3, -1],
  past_due_reminder: [2, 5],
  suspended_reminder: [1, 2, 3, 4, 5, 6, 7, 14, 21, 28, 35, 42, 49, 56],
  win_back: [7, 30],
  deletion_warning: [-7, -1],
} as const satisfies Partial<Record<BillingNotice, readonly number[]>>;

/** The offset (days from `anchor`) whose message is due at `now`, or null. Pure. */
export function dueMilestone(anchor: Date, offsets: readonly number[], now: Date, maxLateDays = MAX_LATE_DAYS): number | null {
  let due: number | null = null;
  for (const o of offsets) {
    const at = anchor.getTime() + o * DAY;
    if (at <= now.getTime() && (due === null || o > due)) due = o;
  }
  if (due === null) return null;
  return now.getTime() - (anchor.getTime() + due * DAY) < maxLateDays * DAY ? due : null;
}

export type FollowUpReport = { followUpsSent: number };

async function send(
  tenantId: string,
  kind: keyof typeof FOLLOW_UPS,
  anchor: Date | null,
  now: Date,
  ctx: Parameters<typeof enqueueBillingNotice>[3],
  key: string,
  report: FollowUpReport,
) {
  if (!anchor) return;
  const offset = dueMilestone(anchor, FOLLOW_UPS[kind], now);
  if (offset === null) return;
  const daysLeft = offset < 0 ? -offset : undefined;
  const n = await enqueueBillingNotice(prisma, tenantId, kind, { ...ctx, ...(daysLeft ? { daysLeft } : {}) }, `followup:${kind}:${offset}:${key}:${anchor.toISOString()}`);
  report.followUpsSent += n;
}

/** Subscription follow-ups. Call in platform context (billing cycle). */
export async function sendBillingFollowUps(now: Date, report: FollowUpReport): Promise<void> {
  const lookback = new Date(now.getTime() - 60 * DAY);
  const subs = await prisma.billingSubscription.findMany({
    where: {
      tenant: { status: { notIn: ["PENDING_DELETION"] } },
      OR: [
        { status: "TRIAL_EXPIRED", trialEndsAt: { gte: lookback } },
        { status: "PAST_DUE" },
        { status: "SUSPENDED" },
        { status: "CANCELLED", cancelledAt: { gte: lookback } },
      ],
    },
    select: { id: true, tenantId: true, status: true, trialEndsAt: true, currentPeriodEnd: true, graceEndsAt: true, cancelledAt: true },
    take: BATCH,
  });
  for (const s of subs) {
    try {
      switch (s.status) {
        case "TRIAL_EXPIRED":
          await send(s.tenantId, "trial_expired_reminder", s.trialEndsAt, now, { date: s.trialEndsAt }, s.id, report);
          break;
        case "PAST_DUE":
          await send(s.tenantId, "past_due_reminder", s.currentPeriodEnd, now, { date: s.graceEndsAt }, s.id, report);
          break;
        case "SUSPENDED":
          await send(s.tenantId, "suspended_reminder", s.graceEndsAt, now, {}, s.id, report);
          break;
        case "CANCELLED":
          await send(s.tenantId, "win_back", s.cancelledAt, now, {}, s.id, report);
          break;
      }
    } catch (err) {
      logger.warn({ err, subscriptionId: s.id }, "billing_follow_up_failed");
    }
  }

  // Renewal reminders: open renewal invoices due in the next few days (T-7 was the invoice e-mail).
  const invoices = await prisma.billingInvoice.findMany({
    where: {
      kind: "RENEWAL",
      status: { in: ["OPEN", "PARTIALLY_PAID"] },
      dueAt: { gt: now, lte: new Date(now.getTime() + 4 * DAY) },
      subscription: { status: "ACTIVE", cancelAtPeriodEnd: false },
    },
    select: { id: true, tenantId: true, number: true, dueAt: true, totalKobo: true, amountPaidKobo: true },
    take: BATCH,
  });
  for (const inv of invoices) {
    try {
      await send(inv.tenantId, "renewal_reminder", inv.dueAt, now, { date: inv.dueAt, invoiceNumber: inv.number, amountKobo: inv.totalKobo - inv.amountPaidKobo }, inv.id, report);
    } catch (err) {
      logger.warn({ err, invoiceId: inv.id }, "billing_follow_up_failed");
    }
  }
}

/**
 * Deletion warnings (T-7, T-1) for workspaces waiting to be deleted. Not a
 * billing step: runs whether or not self-serve billing is on. Platform context.
 */
export async function sendDeletionWarnings(now = new Date()): Promise<FollowUpReport> {
  const report: FollowUpReport = { followUpsSent: 0 };
  const tenants = await prisma.tenant.findMany({
    where: { status: "PENDING_DELETION", deletionDueAt: { gt: now, lte: new Date(now.getTime() + 8 * DAY) } },
    select: { id: true, deletionDueAt: true },
    take: BATCH,
  });
  for (const t of tenants) {
    try {
      await send(t.id, "deletion_warning", t.deletionDueAt, now, { date: t.deletionDueAt }, t.id, report);
    } catch (err) {
      logger.warn({ err, tenantId: t.id }, "deletion_warning_failed");
    }
  }
  return report;
}
