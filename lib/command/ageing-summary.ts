import { prisma } from "@/lib/db/client";
import { formatMoney } from "@/lib/format";

/**
 * CMD-001 sweep: receivables and payables on the Command Center from the
 * DM-008 ageing read model (`party_ageing`, kept by the ageing projection)
 * rather than from open invoices only. One grouped query per tenant: totals
 * per side, the overdue part (everything past due) and the oldest item.
 *
 * Receivables cover client invoices, client debt not yet invoiced and fleet
 * customer deliveries; payables cover supplier orders and transporter
 * settlements (see lib/read-models/ageing.ts).
 */
export type SideSummary = { total: number; overdue: number; over90: number; oldestDays: number; parties: number };
export type AgeingSummary = { receivable: SideSummary | null; payable: SideSummary | null; asOf: Date | null };

const num = (v: unknown) => Number(v ?? 0);
const round = (n: number) => Math.round(n * 100) / 100;

type Group = {
  side: "RECEIVABLE" | "PAYABLE";
  _sum: { total: unknown; current: unknown; over90: unknown };
  _max: { oldestDays: number | null; asOf: Date | null };
  _count: { _all: number };
};

/** Pure: grouped rows → per-side summary (null when the side has no open balance). */
export function summariseAgeing(groups: Group[]): AgeingSummary {
  const out: AgeingSummary = { receivable: null, payable: null, asOf: null };
  for (const g of groups) {
    const total = round(num(g._sum.total));
    if (!(total > 0)) continue;
    const s: SideSummary = {
      total,
      overdue: round(Math.max(0, total - num(g._sum.current))),
      over90: round(num(g._sum.over90)),
      oldestDays: g._max.oldestDays ?? 0,
      parties: g._count._all,
    };
    if (g.side === "RECEIVABLE") out.receivable = s;
    else out.payable = s;
    if (g._max.asOf && (!out.asOf || g._max.asOf > out.asOf)) out.asOf = g._max.asOf;
  }
  return out;
}

export async function ageingSummary(tenantId: string): Promise<AgeingSummary> {
  const groups = await prisma.partyAgeing.groupBy({
    by: ["side"],
    where: { tenantId, total: { gt: 0 } },
    _sum: { total: true, current: true, over90: true },
    _max: { oldestDays: true, asOf: true },
    _count: { _all: true },
  });
  return summariseAgeing(groups as unknown as Group[]);
}

/** Pure: the line under a receivables / payables tile. */
export function ageingNote(s: SideSummary, noun: { one: string; many: string }): string {
  const who = `${s.parties} ${s.parties === 1 ? noun.one : noun.many}`;
  if (s.overdue <= 0) return `${who}, nothing overdue`;
  const oldest = s.oldestDays > 0 ? `, oldest ${s.oldestDays} day${s.oldestDays === 1 ? "" : "s"}` : "";
  return `${formatMoney(s.overdue, { compact: true })} overdue${oldest} · ${who}`;
}
