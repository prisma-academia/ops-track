import { prisma } from "@/lib/db/client";
import { billingMetrics } from "@/lib/billing/console";
import { selfServeBillingEnabled } from "@/lib/billing/access";

/**
 * CON-002: the console overview's business and health numbers (`22` §2:
 * MRR/ARR, new trials, trial→paid conversion, churn, past due, active users,
 * webhook failures, queue depth). Platform context. Money as kobo strings.
 */
const DAY = 86_400_000;

export type BusinessHealth = Awaited<ReturnType<typeof businessHealth>>;

/** `part / whole` as a 0–1 rate, or null when there is nothing to divide. */
export const rate = (part: number, whole: number) => (whole > 0 ? part / whole : null);

export async function businessHealth(now: Date = new Date()) {
  const ago = (days: number) => new Date(now.getTime() - days * DAY);
  const activeSince = (days: number) => ({
    userType: "TENANT" as const,
    revokedAt: null,
    OR: [{ lastSeenAt: { gte: ago(days) } }, { lastSeenAt: null, issuedAt: { gte: ago(days) } }],
  });

  const [billing, newTrials, cohort, converted, cancelled, paying, pastDue, daily, weekly, outboxPending, outboxDead, oldestPending] = await Promise.all([
    billingMetrics(),
    prisma.billingSubscription.count({ where: { trialEndsAt: { not: null }, createdAt: { gte: ago(30) } } }),
    // Trials that started 30–120 days ago have had time to decide.
    prisma.billingSubscription.count({ where: { trialEndsAt: { not: null }, createdAt: { gte: ago(120), lt: ago(30) } } }),
    prisma.billingSubscription.count({
      where: { trialEndsAt: { not: null }, createdAt: { gte: ago(120), lt: ago(30) }, invoices: { some: { status: "PAID" } } },
    }),
    prisma.billingSubscription.count({ where: { status: "CANCELLED", cancelledAt: { gte: ago(30) } } }),
    prisma.billingSubscription.count({ where: { status: { in: ["ACTIVE", "PAST_DUE"] } } }),
    prisma.billingInvoice.aggregate({
      where: { status: { in: ["OPEN", "PARTIALLY_PAID"] }, dueAt: { lt: now } },
      _count: { _all: true },
      _sum: { totalKobo: true, amountPaidKobo: true },
    }),
    prisma.session.groupBy({ by: ["userId"], where: activeSince(1) }),
    prisma.session.groupBy({ by: ["userId"], where: activeSince(7) }),
    prisma.outboxEvent.count({ where: { status: "PENDING" } }),
    prisma.outboxEvent.count({ where: { status: "DEAD" } }),
    prisma.outboxEvent.findFirst({ where: { status: "PENDING", availableAt: { lte: now } }, orderBy: { occurredAt: "asc" }, select: { occurredAt: true } }),
  ]);

  const mrr = BigInt(billing.mrrKobo ?? "0");
  const zero = BigInt(0);
  return {
    billingOn: selfServeBillingEnabled(),
    mrrKobo: mrr.toString(),
    arrKobo: (mrr * BigInt(12)).toString(),
    payingSubscriptions: paying,
    newTrials30d: newTrials,
    conversion: { cohort, converted, rate: rate(converted, cohort) },
    churn30d: { cancelled, base: paying + cancelled, rate: rate(cancelled, paying + cancelled) },
    pastDue: {
      invoices: pastDue._count._all,
      kobo: ((pastDue._sum.totalKobo ?? zero) - (pastDue._sum.amountPaidKobo ?? zero)).toString(),
    },
    activeUsers: { day: daily.length, week: weekly.length },
    webhookFailures: billing.openExceptions,
    outbox: {
      pending: outboxPending,
      dead: outboxDead,
      oldestPendingMinutes: oldestPending ? Math.round((now.getTime() - oldestPending.occurredAt.getTime()) / 60_000) : null,
    },
  };
}
