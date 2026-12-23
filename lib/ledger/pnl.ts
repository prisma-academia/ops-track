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

// ── Monthly comparison and drill-down ───────────────────────────────────────

/** First and last business date of a "YYYY-MM" month. */
export function monthRange(month: string): { from: BusinessDate; to: BusinessDate } {
  const [y, m] = month.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${month}-01` as BusinessDate, to: `${month}-${String(last).padStart(2, "0")}` as BusinessDate };
}

/** The `count` months ending with `month`, oldest first ("YYYY-MM"). */
export function monthsEnding(month: string, count: number): string[] {
  const [y, m] = month.split("-").map(Number);
  return Array.from({ length: count }, (_, i) => {
    const d = new Date(Date.UTC(y, m - 1 - (count - 1 - i), 1));
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
  });
}

export type PnlMonth = PnlBlock & { month: string; netChange: string | null };

/**
 * FIN-006: the consolidated (or station-limited) P&L for each of the months
 * ending with `month`, with the change in net profit against the month before.
 * One grouped query for the whole range, split by journal period.
 */
export async function profitAndLossByMonth(input: { tenantId: string; month: string; count?: number; stationIds?: string[] }): Promise<PnlMonth[]> {
  const months = monthsEnding(input.month, Math.min(Math.max(input.count ?? 6, 1), 24));
  const accounts = await prisma.ledgerAccount.findMany({ where: { tenantId: input.tenantId, type: { in: ["REVENUE", "EXPENSE"] } }, select: { id: true, code: true, name: true, type: true, subtype: true } });
  const byId = new Map(accounts.map((a) => [a.id, a]));
  const perMonth = new Map<string, Map<string, Money>>(months.map((m) => [m, new Map()]));
  if (accounts.length) {
    // Journal periods are "YYYY-MM" of the business date, so one query per month keeps it on the index.
    const sums = await Promise.all(
      months.map((m) => {
        const r = monthRange(m);
        return prisma.journalLine.groupBy({
          by: ["accountId"],
          where: {
            tenantId: input.tenantId,
            accountId: { in: accounts.map((a) => a.id) },
            journal: { businessDate: { gte: toDbDate(r.from), lte: toDbDate(r.to) } },
            ...(input.stationIds ? { stationId: { in: input.stationIds } } : {}),
          },
          _sum: { debit: true, credit: true },
        });
      }),
    );
    months.forEach((m, i) => {
      const g = perMonth.get(m)!;
      for (const s of sums[i]) {
        const a = byId.get(s.accountId)!;
        g.set(a.id, money(signedBalance(a.type, moneyString(s._sum.debit ?? 0), moneyString(s._sum.credit ?? 0))));
      }
    });
  }
  let prev: Money | null = null;
  return months.map((m) => {
    const lines: PnlLine[] = [...perMonth.get(m)!].flatMap(([id, amt]) => {
      const a = byId.get(id)!;
      const section = sectionOf(a.type, a.code, a.subtype);
      return section && !amt.isZero() ? [{ code: a.code, name: a.name, section, amount: moneyString(amt) }] : [];
    });
    const b = block(m, lines);
    const net = money(b.netProfit);
    const row: PnlMonth = { ...b, month: m, netChange: prev === null ? null : moneyString(net.minus(prev)) };
    prev = net;
    return row;
  });
}

export type PnlJournalLine = {
  journalId: string;
  journalNumber: number;
  businessDate: string;
  description: string;
  sourceType: string;
  reversal: boolean;
  accountCode: string;
  accountName: string;
  section: PnlSection;
  /** Effect on profit: positive adds to it (revenue), negative takes from it (costs). */
  effect: string;
  stationId: string | null;
  tripId: string | null;
  memo: string | null;
};

/**
 * FIN-006 drill-down: the posted journal lines behind a P&L figure. `scope`
 * is a station id, "none" (not tied to a station) or "all". Newest first.
 */
export async function pnlJournalLines(input: {
  tenantId: string;
  from: BusinessDate;
  to: BusinessDate;
  scope: { stationId: string } | { tripId: string } | "none" | "all";
  section?: PnlSection;
  stationIds?: string[];
  limit?: number;
  /** Highest limit allowed (the page caps at 1,000; the CSV export goes higher). */
  maxLimit?: number;
}): Promise<{ lines: PnlJournalLine[]; truncated: boolean }> {
  const accounts = await prisma.ledgerAccount.findMany({ where: { tenantId: input.tenantId, type: { in: ["REVENUE", "EXPENSE"] } }, select: { id: true, code: true, name: true, type: true, subtype: true } });
  const wanted = accounts.filter((a) => {
    const s = sectionOf(a.type, a.code, a.subtype);
    return s && (!input.section || s === input.section);
  });
  if (!wanted.length) return { lines: [], truncated: false };
  const byId = new Map(wanted.map((a) => [a.id, a]));
  const limit = Math.min(Math.max(input.limit ?? 300, 1), input.maxLimit ?? 1000);
  const scope = input.scope;
  const scoped =
    scope === "all" ? (input.stationIds ? { stationId: { in: input.stationIds } } : {})
    : scope === "none" ? { stationId: null }
    : "stationId" in scope ? { stationId: scope.stationId }
    : { tripId: scope.tripId };
  const rows = await prisma.journalLine.findMany({
    where: {
      tenantId: input.tenantId,
      accountId: { in: wanted.map((a) => a.id) },
      journal: { businessDate: { gte: toDbDate(input.from), lte: toDbDate(input.to) } },
      ...scoped,
    },
    select: {
      accountId: true, debit: true, credit: true, stationId: true, tripId: true, memo: true,
      journal: { select: { id: true, number: true, businessDate: true, description: true, sourceType: true, reversalOfId: true } },
    },
    orderBy: [{ journal: { businessDate: "desc" } }, { journal: { number: "desc" } }, { lineNo: "asc" }],
    take: limit + 1,
  });
  const lines = rows.slice(0, limit).map((r): PnlJournalLine => {
    const a = byId.get(r.accountId)!;
    const balance = signedBalance(a.type, moneyString(r.debit), moneyString(r.credit));
    return {
      journalId: r.journal.id,
      journalNumber: r.journal.number,
      businessDate: r.journal.businessDate.toISOString().slice(0, 10),
      description: r.journal.description,
      sourceType: r.journal.sourceType,
      reversal: !!r.journal.reversalOfId,
      accountCode: a.code,
      accountName: a.name,
      section: sectionOf(a.type, a.code, a.subtype)!,
      effect: moneyString(a.type === "REVENUE" ? balance : money(balance).negated()),
      stationId: r.stationId,
      tripId: r.tripId,
      memo: r.memo,
    };
  });
  return { lines, truncated: rows.length > limit };
}

/** Drill-down scope from a query string: a station id, `trip:<id>`, `none` or `all`. */
export function parsePnlScope(raw: string): { stationId: string } | { tripId: string } | "none" | "all" {
  if (raw === "all" || raw === "none") return raw;
  if (raw.startsWith("trip:")) return { tripId: raw.slice(5) };
  return { stationId: raw };
}
