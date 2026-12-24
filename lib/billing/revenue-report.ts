import { prisma } from "@/lib/db/client";
import { koboJson, ZERO } from "./money";
import { recurringPerPeriod } from "./addon-price";

/**
 * CON-004: revenue reports for the console (todov1/22 §2.1 "revenue reports").
 *
 *   - MRR by plan now: the same monthly-equivalent figure as the Billing
 *     overview (plan price + add-ons, VAT excluded, yearly ÷ 12), split by plan.
 *   - Month by month (last N calendar months, UTC): invoiced ex VAT, VAT,
 *     collected, and MRR movement (new, expansion, contraction, churned).
 *
 * MRR movement is worked out from **paid recurring invoices** (SUBSCRIPTION
 * and RENEWAL; prorations and manual invoices are left out): each invoice's
 * subtotal (after coupons, before VAT) is spread over the months its period
 * covers, giving each subscription a monthly value per month. Comparing one
 * month with the one before gives the movement. There is no snapshot table,
 * so the history is rebuilt from invoices each time (cheap at our size).
 * Platform context.
 */
const RECURRING = ["SUBSCRIPTION", "RENEWAL"];
const TWELVE = BigInt(12);
const DAY = 86_400_000;

export type MonthKey = string; // "2027-01"

export const monthKey = (d: Date): MonthKey => d.toISOString().slice(0, 7);

/** The last `n` calendar months (UTC), oldest first, ending with the month of `now`. */
export function lastMonths(n: number, now: Date): MonthKey[] {
  const out: MonthKey[] = [];
  for (let i = n - 1; i >= 0; i--) out.push(monthKey(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1))));
  return out;
}

const monthStart = (k: MonthKey) => new Date(`${k}-01T00:00:00Z`);
const nextMonth = (k: MonthKey) => {
  const d = monthStart(k);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1));
};

export type RecurringInvoice = { subscriptionId: string; subtotalKobo: bigint; periodStart: Date; periodEnd: Date };

/** Whole months in a billing period (1 for a month, 12 for a year; never 0). */
export function periodMonths(start: Date, end: Date): number {
  return Math.max(1, Math.round((end.getTime() - start.getTime()) / DAY / 30.44));
}

/**
 * Monthly value per subscription per month (pure). A month counts when the
 * period covers its first day; when two invoices cover the same month (an
 * upgrade), the later-starting one wins.
 */
export function monthlyValues(invoices: readonly RecurringInvoice[], months: readonly MonthKey[]): Map<MonthKey, Map<string, bigint>> {
  const out = new Map<MonthKey, Map<string, bigint>>(months.map((m) => [m, new Map()]));
  const starts = new Map<string, number>(); // `${month}|${sub}` → periodStart of the invoice used
  for (const inv of invoices) {
    const per = inv.subtotalKobo / BigInt(periodMonths(inv.periodStart, inv.periodEnd));
    for (const m of months) {
      const first = monthStart(m);
      if (!(inv.periodStart <= first && inv.periodEnd > first)) continue;
      const key = `${m}|${inv.subscriptionId}`;
      const prev = starts.get(key);
      if (prev !== undefined && prev > inv.periodStart.getTime()) continue;
      starts.set(key, inv.periodStart.getTime());
      out.get(m)!.set(inv.subscriptionId, per);
    }
  }
  return out;
}

export type Movement = { mrrKobo: bigint; newKobo: bigint; expansionKobo: bigint; contractionKobo: bigint; churnedKobo: bigint; paying: number };

/** Month-on-month movement (pure). The first month has no "before", so all of it counts as its MRR only. */
export function mrrMovement(values: Map<MonthKey, Map<string, bigint>>, months: readonly MonthKey[], before?: Map<string, bigint>): Map<MonthKey, Movement> {
  const out = new Map<MonthKey, Movement>();
  let prev: Map<string, bigint> | undefined = before;
  for (const m of months) {
    const cur = values.get(m) ?? new Map<string, bigint>();
    const mv: Movement = { mrrKobo: ZERO, newKobo: ZERO, expansionKobo: ZERO, contractionKobo: ZERO, churnedKobo: ZERO, paying: cur.size };
    for (const v of cur.values()) mv.mrrKobo += v;
    if (prev) {
      for (const [sub, v] of cur) {
        const p = prev.get(sub) ?? ZERO;
        if (p === ZERO) mv.newKobo += v;
        else if (v > p) mv.expansionKobo += v - p;
        else if (v < p) mv.contractionKobo += p - v;
      }
      for (const [sub, p] of prev) if (!cur.has(sub)) mv.churnedKobo += p;
    }
    out.set(m, mv);
    prev = cur;
  }
  return out;
}

export async function mrrByPlan(now = new Date()) {
  const live = await prisma.billingSubscription.findMany({
    where: { status: { in: ["ACTIVE", "PAST_DUE"] } },
    select: {
      tenantId: true,
      planVersion: { select: { priceKobo: true, interval: true, plan: { select: { code: true, name: true } } } },
      items: { select: { addonId: true, quantity: true, addon: { select: { unitPriceKobo: true } } } },
    },
  });
  // Q6: add-ons at the price each workspace pays now (locked old price during a notice).
  const perPeriod = await recurringPerPeriod(prisma, live, now);
  const by = new Map<string, { code: string; name: string; subscriptions: number; mrr: bigint }>();
  for (const [idx, s] of live.entries()) {
    const per = perPeriod[idx]!;
    const mrr = s.planVersion.interval === "YEAR" ? per / TWELVE : per;
    const p = s.planVersion.plan;
    const row = by.get(p.code) ?? { code: p.code, name: p.name, subscriptions: 0, mrr: ZERO };
    row.subscriptions++;
    row.mrr += mrr;
    by.set(p.code, row);
  }
  return [...by.values()].sort((a, b) => (b.mrr > a.mrr ? 1 : b.mrr < a.mrr ? -1 : a.name.localeCompare(b.name)));
}

export type RevenueMonth = {
  month: MonthKey;
  invoicedKobo: string;
  vatKobo: string;
  collectedKobo: string;
  mrrKobo: string;
  newKobo: string;
  expansionKobo: string;
  contractionKobo: string;
  churnedKobo: string;
  paying: number;
};

export async function revenueReport(input: { months?: number; now?: Date } = {}) {
  const now = input.now ?? new Date();
  const n = Math.min(Math.max(input.months ?? 12, 1), 36);
  const months = lastMonths(n, now);
  // One month before the window, so the first month has a "before" for movement.
  const all = lastMonths(n + 1, now);
  const from = monthStart(all[0]!);
  const to = nextMonth(months[months.length - 1]!);

  const [issued, paid, recurring, plans] = await Promise.all([
    prisma.billingInvoice.findMany({
      where: { issuedAt: { gte: monthStart(months[0]!), lt: to }, status: { notIn: ["DRAFT", "VOID"] } },
      select: { issuedAt: true, subtotalKobo: true, vatKobo: true },
    }),
    prisma.billingPaymentAttempt.findMany({
      // Money that arrived (top-ups included), by the day it arrived; reversed payments are left out.
      where: { status: { in: ["PAID", "UNDERPAID", "OVERPAID", "LATE_PAYMENT"] }, paidAt: { gte: monthStart(months[0]!), lt: to } },
      select: { paidAt: true, amountReceivedKobo: true },
    }),
    prisma.billingInvoice.findMany({
      where: { kind: { in: RECURRING }, status: "PAID", subscriptionId: { not: null }, periodStart: { lt: to }, periodEnd: { gt: from } },
      select: { subscriptionId: true, subtotalKobo: true, periodStart: true, periodEnd: true },
    }),
    mrrByPlan(),
  ]);

  const sumBy = <T,>(rows: T[], at: (r: T) => Date | null, val: (r: T) => bigint) => {
    const m = new Map<MonthKey, bigint>();
    for (const r of rows) {
      const d = at(r);
      if (!d) continue;
      const k = monthKey(d);
      m.set(k, (m.get(k) ?? ZERO) + val(r));
    }
    return m;
  };
  const invoiced = sumBy(issued, (r) => r.issuedAt, (r) => r.subtotalKobo);
  const vat = sumBy(issued, (r) => r.issuedAt, (r) => r.vatKobo);
  const collected = sumBy(paid, (r) => r.paidAt, (r) => r.amountReceivedKobo);

  const inv: RecurringInvoice[] = recurring
    .filter((r) => r.subscriptionId && r.periodStart && r.periodEnd)
    .map((r) => ({ subscriptionId: r.subscriptionId!, subtotalKobo: r.subtotalKobo, periodStart: r.periodStart!, periodEnd: r.periodEnd! }));
  const values = monthlyValues(inv, all);
  const movement = mrrMovement(values, months, values.get(all[0]!));

  const rows: RevenueMonth[] = months.map((m) => {
    const mv = movement.get(m)!;
    return {
      month: m,
      invoicedKobo: (invoiced.get(m) ?? ZERO).toString(),
      vatKobo: (vat.get(m) ?? ZERO).toString(),
      collectedKobo: (collected.get(m) ?? ZERO).toString(),
      mrrKobo: mv.mrrKobo.toString(),
      newKobo: mv.newKobo.toString(),
      expansionKobo: mv.expansionKobo.toString(),
      contractionKobo: mv.contractionKobo.toString(),
      churnedKobo: mv.churnedKobo.toString(),
      paying: mv.paying,
    };
  });
  const totalMrr = plans.reduce((a, p) => a + p.mrr, ZERO);
  return {
    months: rows,
    byPlan: plans.map((p) => ({ code: p.code, name: p.name, subscriptions: p.subscriptions, mrrKobo: koboJson(p.mrr)!, share: totalMrr > ZERO ? Number((p.mrr * BigInt(10000)) / totalMrr) / 10000 : null })),
    mrrNowKobo: koboJson(totalMrr)!,
  };
}

export const REVENUE_CSV_HEADER = ["Month", "Invoiced ex VAT (NGN)", "VAT (NGN)", "Collected (NGN)", "MRR from paid invoices (NGN)", "New (NGN)", "Expansion (NGN)", "Contraction (NGN)", "Churned (NGN)", "Paying subscriptions"] as const;

const nairaCell = (s: string) => {
  const k = BigInt(s);
  const neg = k < ZERO;
  const a = neg ? -k : k;
  return `${neg ? "-" : ""}${a / BigInt(100)}.${(a % BigInt(100)).toString().padStart(2, "0")}`;
};

export function revenueCsvRow(r: RevenueMonth): unknown[] {
  return [r.month, nairaCell(r.invoicedKobo), nairaCell(r.vatKobo), nairaCell(r.collectedKobo), nairaCell(r.mrrKobo), nairaCell(r.newKobo), nairaCell(r.expansionKobo), nairaCell(r.contractionKobo), nairaCell(r.churnedKobo), r.paying];
}
