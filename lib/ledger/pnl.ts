import { prisma } from "@/lib/db/client";
import { money, moneyString, sumMoney, ZERO_MONEY, type Money } from "@/lib/shared/money";
import { toDbDate, type BusinessDate } from "@/lib/shared/time";
import { signedBalance } from "./journal-rules";

/**
 * FIN-006 (US-13.3): profit and loss from the ledger, by station, by trip or
 * consolidated. Read from posted journal lines (reversals included, so a
 * reopened day nets to nothing). Internal deliveries are inventory transfers
 * at landed cost in the ledger (ADR-DM-03), so they never book revenue and
 * the consolidated view needs no separate elimination line.
 */
export type PnlSection = "revenue" | "costOfSales" | "operatingExpenses";
export type PnlLine = { code: string; name: string; section: PnlSection; amount: string };
export type PnlBlock = {
  key: string | null;
  lines: PnlLine[];
  revenue: string;
  costOfSales: string;
  grossProfit: string;
  operatingExpenses: string;
  netProfit: string;
  /** Gross margin as a percentage of revenue, or null with no revenue. */
  grossMarginPct: string | null;
};

/** Which P&L section an account belongs to (null: balance sheet, not P&L). */
export function sectionOf(type: string, code: string, subtype: string | null): PnlSection | null {
  if (type === "REVENUE") return "revenue";
  if (type !== "EXPENSE") return null;
  // Fuel cost, transport and product losses are direct costs; everything else is overhead.
  if (subtype === "cogs" || code.startsWith("5")) return "costOfSales";
  return "operatingExpenses";
}

function block(key: string | null, lines: PnlLine[]): PnlBlock {
  const total = (s: PnlSection) => sumMoney(lines.filter((l) => l.section === s).map((l) => l.amount));
  const revenue = total("revenue");
  const cost = total("costOfSales");
  const opex = total("operatingExpenses");
  const gross = revenue.minus(cost);
  return {
    key,
    lines: lines.sort((a, b) => a.code.localeCompare(b.code)),
    revenue: moneyString(revenue),
    costOfSales: moneyString(cost),
    grossProfit: moneyString(gross),
    operatingExpenses: moneyString(opex),
    netProfit: moneyString(gross.minus(opex)),
    grossMarginPct: revenue.isZero() ? null : gross.dividedBy(revenue).times(100).toFixed(1),
  };
}

export async function profitAndLoss(input: { tenantId: string; from: BusinessDate; to: BusinessDate; by: "station" | "trip" | "none"; stationIds?: string[] }) {
  const accounts = await prisma.ledgerAccount.findMany({ where: { tenantId: input.tenantId, type: { in: ["REVENUE", "EXPENSE"] } }, select: { id: true, code: true, name: true, type: true, subtype: true } });
  const byId = new Map(accounts.map((a) => [a.id, a]));
  if (!accounts.length) return { blocks: [] as PnlBlock[], total: block(null, []) };
  const dim = input.by === "station" ? "stationId" : input.by === "trip" ? "tripId" : null;
  const sums = await prisma.journalLine.groupBy({
    by: dim ? ["accountId", dim] : ["accountId"],
    where: {
      tenantId: input.tenantId,
      accountId: { in: accounts.map((a) => a.id) },
      journal: { businessDate: { gte: toDbDate(input.from), lte: toDbDate(input.to) } },
      ...(input.stationIds ? { stationId: { in: input.stationIds } } : {}),
    },
    _sum: { debit: true, credit: true },
  });
  const groups = new Map<string | null, Map<string, Money>>();
  for (const s of sums) {
    const a = byId.get(s.accountId)!;
    const key = dim ? ((s as unknown as Record<string, string | null>)[dim] ?? null) : null;
    const amount = signedBalance(a.type, moneyString(s._sum.debit ?? 0), moneyString(s._sum.credit ?? 0));
    const g = groups.get(key) ?? new Map<string, Money>();
    g.set(a.id, (g.get(a.id) ?? ZERO_MONEY).plus(money(amount)));
    groups.set(key, g);
  }
  const toLines = (g: Map<string, Money>): PnlLine[] =>
    [...g].flatMap(([id, amt]) => {
      const a = byId.get(id)!;
      const section = sectionOf(a.type, a.code, a.subtype);
      return section && !amt.isZero() ? [{ code: a.code, name: a.name, section, amount: moneyString(amt) }] : [];
    });
  const blocks = [...groups].map(([key, g]) => block(key, toLines(g))).filter((b) => b.lines.length);
  const all = new Map<string, Money>();
  for (const g of groups.values()) for (const [id, amt] of g) all.set(id, (all.get(id) ?? ZERO_MONEY).plus(amt));
  return { blocks, total: block(null, toLines(all)) };
}
