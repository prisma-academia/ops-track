import { prisma } from "@/lib/db/client";
import { fleetLedgerWhere } from "@/lib/finance/fleet-ledger";

/**
 * FLT-005 follow-up: transporter balances with ageing. The balance is the
 * same as on the statement (approved settlement nets − transport payments,
 * FLT-005). Ageing allocates payments to the oldest approved settlements
 * first (first in, first out) and ages what is left by the approval date:
 *
 *   owed to the transporter   positive nets not yet paid
 *   owed by the transporter   negative nets (deductions beyond the fee) not
 *                             yet recovered: a receivable from the transporter
 *
 * Payments clear positive nets; a negative net reduces what later payments
 * must cover, so it is netted first against unpaid positive nets.
 */

export const AGE_BUCKETS = [
  { key: "d0_30", label: "0–30 days", max: 30 },
  { key: "d31_60", label: "31–60 days", max: 60 },
  { key: "d61_90", label: "61–90 days", max: 90 },
  { key: "d90p", label: "Over 90 days", max: Infinity },
] as const;
export type AgeKey = (typeof AGE_BUCKETS)[number]["key"];
type Buckets = Record<AgeKey, number>;

const DAY = 86_400_000;
const r2 = (n: number) => Math.round(n * 100) / 100;
const empty = (): Buckets => ({ d0_30: 0, d31_60: 0, d61_90: 0, d90p: 0 });
const bucketOf = (days: number): AgeKey => AGE_BUCKETS.find((b) => days <= b.max)!.key;

export type AgeingInput = { settlements: Array<{ approvedAt: Date; net: number }>; paid: number };

/** Pure: one transporter's balance and its ageing. */
export function ageTransporter(input: AgeingInput, now: Date) {
  const items = [...input.settlements].sort((a, b) => a.approvedAt.getTime() - b.approvedAt.getTime()).map((s) => ({ ...s, open: s.net }));
  // Negative nets first offset the oldest positive ones (the transporter's debt is set against what it is owed).
  for (const neg of items.filter((i) => i.open < 0)) {
    for (const pos of items) {
      if (neg.open >= 0) break;
      if (pos.open <= 0) continue;
      const take = Math.min(pos.open, -neg.open);
      pos.open -= take;
      neg.open += take;
    }
  }
  // Payments clear the oldest positive nets.
  let pay = input.paid;
  for (const pos of items) {
    if (pay <= 0) break;
    if (pos.open <= 0) continue;
    const take = Math.min(pos.open, pay);
    pos.open -= take;
    pay -= take;
  }
  const owedTo = empty();
  const owedBy = empty();
  let oldestOpenDays: number | null = null;
  for (const i of items) {
    if (Math.abs(i.open) < 0.005) continue;
    const days = Math.max(0, Math.floor((now.getTime() - i.approvedAt.getTime()) / DAY));
    const k = bucketOf(days);
    if (i.open > 0) owedTo[k] += i.open;
    else owedBy[k] += -i.open;
    oldestOpenDays = Math.max(oldestOpenDays ?? 0, days);
  }
  // Payments beyond everything settled are an advance to the transporter (it owes them back or they cover future trips).
  const overpaid = Math.max(0, pay);
  const settled = items.reduce((s, i) => s + i.net, 0);
  const round = (b: Buckets) => Object.fromEntries(Object.entries(b).map(([k, v]) => [k, r2(v)])) as Buckets;
  return { settled: r2(settled), paid: r2(input.paid), balance: r2(settled - input.paid), owedTo: round(owedTo), owedBy: round(owedBy), overpaid: r2(overpaid), oldestOpenDays };
}

export type TransporterAgeingRow = ReturnType<typeof ageTransporter> & { transporterId: string; name: string; active: boolean };

/** Every transporter with approved settlements or payments, biggest balance either way first. */
export async function transporterAgeing(tenantId: string, now = new Date()) {
  const [transporters, settlements, payments, adjustments] = await Promise.all([
    prisma.transporter.findMany({ where: { tenantId }, select: { id: true, name: true, isActive: true, status: true } }),
    prisma.tripSettlement.findMany({ where: { tenantId, status: "APPROVED", approvedAt: { not: null, lte: now } }, select: { transporterId: true, approvedAt: true, feeNet: true } }),
    prisma.transaction.findMany({
      where: fleetLedgerWhere({ tenantId, type: "OUTFLOW", category: "TRANSPORT_PAYMENT", createdAt: { lte: now } }),
      select: { amount: true, transporterId: true, transport: { select: { transporterId: true } } },
    }),
    // Q20: accepted dispute adjustments age like a settlement approved the day they were accepted.
    prisma.settlementDispute.findMany({ where: { tenantId, status: "ACCEPTED", decidedAt: { not: null, lte: now } }, select: { transporterId: true, decidedAt: true, adjustmentAmount: true } }),
  ]);
  const paidBy = new Map<string, number>();
  for (const p of payments) {
    const id = p.transporterId ?? p.transport?.transporterId;
    if (id) paidBy.set(id, (paidBy.get(id) ?? 0) + Number(p.amount));
  }
  const byT = new Map<string, Array<{ approvedAt: Date; net: number }>>();
  for (const s of settlements) {
    if (!s.transporterId) continue;
    byT.set(s.transporterId, [...(byT.get(s.transporterId) ?? []), { approvedAt: s.approvedAt!, net: Number(s.feeNet) }]);
  }
  for (const a of adjustments) {
    if (!a.transporterId) continue;
    byT.set(a.transporterId, [...(byT.get(a.transporterId) ?? []), { approvedAt: a.decidedAt!, net: Number(a.adjustmentAmount ?? 0) }]);
  }
  const rows: TransporterAgeingRow[] = transporters
    .filter((t) => byT.has(t.id) || paidBy.has(t.id))
    .map((t) => ({ transporterId: t.id, name: t.name, active: t.isActive && t.status === "ACTIVE", ...ageTransporter({ settlements: byT.get(t.id) ?? [], paid: paidBy.get(t.id) ?? 0 }, now) }))
    .sort((a, b) => Math.abs(b.balance) - Math.abs(a.balance));
  const sum = (pick: (r: TransporterAgeingRow) => Buckets) => {
    const out = empty();
    for (const r of rows) for (const b of AGE_BUCKETS) out[b.key] += pick(r)[b.key];
    return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, r2(v)])) as Buckets;
  };
  return { rows, totals: { owedTo: sum((r) => r.owedTo), owedBy: sum((r) => r.owedBy), overpaid: r2(rows.reduce((s, r) => s + r.overpaid, 0)) }, asOf: now.toISOString() };
}
export type TransporterAgeing = Awaited<ReturnType<typeof transporterAgeing>>;
