import { prisma } from "@/lib/db/client";
import { addDays, fromDbDate, toDbDate, type BusinessDate } from "@/lib/shared/time";
import { sectionOf } from "@/lib/ledger/pnl";

/**
 * CMD-001 follow-up: 14-day history for the Command Center's money tiles,
 * from posted journal lines (reversals included).
 *
 *   - margin: gross margin % per day (null on a day with no revenue);
 *   - cash:   closing balance of cash, cash in transit and bank (1000, 1010,
 *             1100) at the end of each day;
 *   - receivables: closing balance of accounts receivable (1200) at the end
 *             of each day (the receivables tile's sparkline).
 *
 * Two grouped queries for the window plus one aggregate per balance series
 * for the opening balance; numbers are plain floats because they only draw
 * a sparkline.
 */
export const CASH_CODES = ["1000", "1010", "1100"] as const;
export const RECEIVABLE_CODES = ["1200"] as const;

const num = (v: unknown) => Number(v ?? 0);

export type MoneySeries = { margin: (number | null)[]; cash: number[]; receivables: number[] };

export async function moneySeries(tenantId: string, from: BusinessDate, to: BusinessDate): Promise<MoneySeries> {
  const dates: BusinessDate[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) dates.push(d);
  const accounts = await prisma.ledgerAccount.findMany({ where: { tenantId }, select: { id: true, code: true, type: true, subtype: true } });
  if (!accounts.length) return { margin: dates.map(() => null), cash: dates.map(() => 0), receivables: dates.map(() => 0) };
  const byId = new Map(accounts.map((a) => [a.id, a]));
  const cashIds = accounts.filter((a) => (CASH_CODES as readonly string[]).includes(a.code)).map((a) => a.id);
  const arIds = accounts.filter((a) => (RECEIVABLE_CODES as readonly string[]).includes(a.code)).map((a) => a.id);
  const pnlIds = accounts.filter((a) => sectionOf(a.type, a.code, a.subtype) === "revenue" || sectionOf(a.type, a.code, a.subtype) === "costOfSales").map((a) => a.id);
  const ids = [...cashIds, ...arIds, ...pnlIds];

  const openingOf = (accountIds: string[]) =>
    accountIds.length
      ? prisma.journalLine.aggregate({
          where: { tenantId, accountId: { in: accountIds }, journal: { businessDate: { lt: toDbDate(from) } } },
          _sum: { debit: true, credit: true },
        })
      : Promise.resolve(null);

  const [journals, opening, arOpening] = await Promise.all([
    prisma.journal.findMany({
      where: { tenantId, businessDate: { gte: toDbDate(from), lte: toDbDate(to) }, lines: { some: { accountId: { in: ids } } } },
      select: { id: true, businessDate: true },
    }),
    openingOf(cashIds),
    openingOf(arIds),
  ]);
  const dayOf = new Map(journals.map((j) => [j.id, fromDbDate(j.businessDate)]));
  const sums = journals.length
    ? await prisma.journalLine.groupBy({
        by: ["journalId", "accountId"],
        where: { tenantId, journalId: { in: journals.map((j) => j.id) }, accountId: { in: ids } },
        _sum: { debit: true, credit: true },
      })
    : [];

  const revenue = new Map<string, number>();
  const cost = new Map<string, number>();
  const cashNet = new Map<string, number>();
  const arNet = new Map<string, number>();
  for (const s of sums) {
    const day = dayOf.get(s.journalId);
    const a = byId.get(s.accountId);
    if (!day || !a) continue;
    const debit = num(s._sum.debit);
    const credit = num(s._sum.credit);
    const section = sectionOf(a.type, a.code, a.subtype);
    if (section === "revenue") revenue.set(day, (revenue.get(day) ?? 0) + credit - debit);
    else if (section === "costOfSales") cost.set(day, (cost.get(day) ?? 0) + debit - credit);
    if (cashIds.includes(a.id)) cashNet.set(day, (cashNet.get(day) ?? 0) + debit - credit);
    if (arIds.includes(a.id)) arNet.set(day, (arNet.get(day) ?? 0) + debit - credit);
  }

  const running = (start: { _sum: { debit: unknown; credit: unknown } } | null, net: Map<string, number>) => {
    let balance = start ? num(start._sum.debit) - num(start._sum.credit) : 0;
    return dates.map((d) => (balance += net.get(d) ?? 0));
  };
  const margin = dates.map((d) => {
    const r = revenue.get(d) ?? 0;
    return r === 0 ? null : ((r - (cost.get(d) ?? 0)) / r) * 100;
  });
  return { margin, cash: running(opening, cashNet), receivables: running(arOpening, arNet) };
}
