import { prisma } from "@/lib/db/client";
import { getTenantPolicy } from "@/lib/tenant/policy";
import { addDays, businessDateOf, toDbDate, fromDbDate, type BusinessDate } from "@/lib/shared/time";
import { listExceptions } from "@/lib/exceptions/inbox";
import { fleetExceptions } from "@/lib/exceptions/fleet";
import { profitAndLoss } from "@/lib/ledger/pnl";
import { formatMoney } from "@/lib/format";
import { logger } from "@/lib/logger";
import { moneySeries } from "./money-series";
import { ageingNote, ageingSummary } from "./ageing-summary";

/**
 * CMD-001: the Command Center's data. Station figures come from the KPI read
 * models (DM-008); margin and cash position from the ledger (posted journal
 * lines, already aggregated per account); receivables from open client
 * invoices; plus small live counts (exceptions, approvals, trips). Yesterday
 * is the latest complete business day in the tenant's time zone; it is
 * compared with the average of the seven days before it, and each KPI
 * carries 14 days of history for its sparkline.
 *
 * Station parts are left out for fleet-only tenants and fleet parts for
 * station-only ones, so each tenant sees what it runs.
 */
const num = (v: unknown) => Number(v ?? 0);
const DAYS = 14;
export const LOAD_TARGET_MS = 2000;

export type Kpi = {
  key: string;
  label: string;
  value: number;
  unit: "litres" | "naira" | "count" | "percent";
  baseline: number | null;
  tone: "good" | "warning" | "critical" | "neutral";
  href: string;
  /** Oldest first, one per day up to yesterday; null where nothing was reported. */
  series?: (number | null)[];
  /** Extra line under the value (e.g. "₦1.2M overdue"). */
  note?: string;
};

export type StationRow = { stationId: string; name: string; reported: boolean; litres: number; sales: number; variancePct: number | null; varianceOver: boolean };

export type OverviewScope = { tenantId: string; userId: string; orgId: string | null; modules: string[]; hasStation?: boolean; hasFleet?: boolean };

export async function commandOverview(scope: OverviewScope, now = new Date()) {
  const started = performance.now();
  const hasStation = scope.hasStation ?? scope.modules.includes("STATION");
  const hasFleet = scope.hasFleet ?? scope.modules.includes("FLEET");
  const policy = await getTenantPolicy(scope.tenantId, now);
  const yesterday = addDays(businessDateOf(now, policy.timezone), -1);
  const from = addDays(yesterday, -(DAYS - 1));
  const dates = Array.from({ length: DAYS }, (_, i) => addDays(from, i));
  const kpis: Kpi[] = [];
  let hasData = false;
  let league: StationRow[] = [];

  if (hasStation) {
    const stationWhere = { tenantId: scope.tenantId, ...(scope.orgId ? { organizationId: scope.orgId } : {}) };
    const [days, stations, perStation] = await Promise.all([
      prisma.kpiTenantDay.findMany({
        where: { tenantId: scope.tenantId, businessDate: { gte: toDbDate(from), lte: toDbDate(yesterday) } },
        orderBy: { businessDate: "asc" },
      }),
      prisma.station.findMany({ where: stationWhere, select: { id: true, name: true }, orderBy: { name: "asc" } }),
      prisma.kpiStationDay.findMany({
        where: { tenantId: scope.tenantId, businessDate: { gte: toDbDate(from), lte: toDbDate(yesterday) }, ...(scope.orgId ? { station: { organizationId: scope.orgId } } : {}) },
        select: { stationId: true, businessDate: true, productType: true, litresSold: true, salesAmount: true, dipMinusMeter: true },
      }),
    ]);
    const byDate = new Map(days.map((d) => [fromDbDate(d.businessDate), d]));
    const y = byDate.get(yesterday);
    hasData = !!y;
    const prior = Array.from({ length: 7 }, (_, i) => byDate.get(addDays(yesterday, -(i + 1)))).filter(Boolean) as typeof days;
    const avg = (f: (d: (typeof days)[number]) => number) => (prior.length ? prior.reduce((s, d) => s + f(d), 0) / prior.length : null);
    const series = (f: (d: (typeof days)[number]) => number) => dates.map((d) => { const row = byDate.get(d); return row ? f(row) : null; });

    // Variance %: |dip − meter| over litres sold, per day, from the station read model.
    const varByDate = new Map<string, { gap: number; litres: number }>();
    const overTolerance = new Set<string>();
    for (const r of perStation) {
      const d = fromDbDate(r.businessDate);
      const v = varByDate.get(d) ?? { gap: 0, litres: 0 };
      v.gap += Math.abs(num(r.dipMinusMeter));
      v.litres += num(r.litresSold);
      varByDate.set(d, v);
      const limit = (policy.tolerances.stockVariancePct as Record<string, number>)[r.productType];
      if (d === yesterday && limit !== undefined && num(r.litresSold) > 0 && (Math.abs(num(r.dipMinusMeter)) / num(r.litresSold)) * 100 > limit) overTolerance.add(r.stationId);
    }
    const pct = (d: string) => { const v = varByDate.get(d); return v && v.litres > 0 ? (v.gap / v.litres) * 100 : null; };
    const yPct = pct(yesterday);

    const shortOver = num(y?.shortOver);
    const tolerance = policy.tolerances.cashShort;
    const reporting = y?.stationsReporting ?? 0;
    const total = stations.length;
    const dayHref = "/admin/command/approvals";

    kpis.push(
      { key: "litres", label: "Litres sold", value: num(y?.litresSold), unit: "litres", baseline: avg((d) => num(d.litresSold)), tone: "neutral", href: dayHref, series: series((d) => num(d.litresSold)) },
      { key: "sales", label: "Sales value", value: num(y?.salesAmount), unit: "naira", baseline: avg((d) => num(d.salesAmount)), tone: "neutral", href: "/admin/station/sales-reports", series: series((d) => num(d.salesAmount)) },
      {
        key: "variance", label: "Stock variance", value: yPct ?? 0, unit: "percent", baseline: null,
        tone: yPct === null ? "neutral" : overTolerance.size ? "warning" : "good", href: "/admin/command/exceptions",
        series: dates.map(pct), note: overTolerance.size ? `${overTolerance.size} station${overTolerance.size === 1 ? "" : "s"} beyond tolerance` : undefined,
      },
      {
        key: "shortOver", label: shortOver < 0 ? "Cash short" : "Cash over", value: Math.abs(shortOver), unit: "naira", baseline: null,
        tone: shortOver < -tolerance ? "critical" : Math.abs(shortOver) > tolerance ? "warning" : "good", href: dayHref, series: series((d) => num(d.shortOver)),
      },
      {
        key: "reporting", label: "Stations reported", value: reporting, unit: "count", baseline: total,
        tone: total === 0 ? "neutral" : reporting >= total ? "good" : reporting === 0 ? "critical" : "warning", href: dayHref,
      },
    );

    // League table (EX-3): yesterday per station, worst first.
    const yRows = perStation.filter((r) => fromDbDate(r.businessDate) === yesterday);
    league = stations.map((s) => {
      const mine = yRows.filter((r) => r.stationId === s.id);
      const litres = mine.reduce((n, r) => n + num(r.litresSold), 0);
      const gap = mine.reduce((n, r) => n + Math.abs(num(r.dipMinusMeter)), 0);
      return { stationId: s.id, name: s.name, reported: mine.length > 0, litres, sales: mine.reduce((n, r) => n + num(r.salesAmount), 0), variancePct: litres > 0 ? (gap / litres) * 100 : null, varianceOver: overTolerance.has(s.id) };
    }).sort((a, b) => Number(a.reported) - Number(b.reported) || Number(b.varianceOver) - Number(a.varianceOver) || (b.variancePct ?? 0) - (a.variancePct ?? 0));
  }

  // Money: margin and cash position from the ledger; receivables and payables
  // from the ageing read model (DM-008), open invoices when it is still empty.
  const [pnl, cashSums, ledgerAccounts, receivables, ageing] = await Promise.all([
    profitAndLoss({ tenantId: scope.tenantId, from: yesterday, to: yesterday, by: "none" }),
    prisma.journalLine.groupBy({
      by: ["accountId"],
      where: { tenantId: scope.tenantId, account: { code: { in: ["1000", "1010", "1100"] } }, journal: { businessDate: { lte: toDbDate(yesterday) } } },
      _sum: { debit: true, credit: true },
    }),
    prisma.ledgerAccount.count({ where: { tenantId: scope.tenantId } }),
    hasStation
      ? prisma.clientInvoice.findMany({
          where: { tenantId: scope.tenantId, status: { in: ["UNPAID", "ISSUED", "PART_PAID", "OVERDUE"] } },
          select: { totalAmount: true, amountPaid: true, status: true },
        })
      : Promise.resolve([]),
    ageingSummary(scope.tenantId),
  ]);
  let arSeries: number[] | undefined;
  if (ledgerAccounts > 0) {
    // CMD-001 follow-up: 14-day sparklines on the margin, cash and receivables tiles.
    const series = await moneySeries(scope.tenantId, from, yesterday);
    if (series.receivables.some((v) => v !== 0)) arSeries = series.receivables;
    const margin = pnl.total.grossMarginPct;
    if (margin !== null) {
      kpis.push({ key: "margin", label: "Gross margin", value: Number(margin), unit: "percent", baseline: null, tone: Number(margin) < 0 ? "critical" : "neutral", href: "/admin/finance/profit-and-loss", series: series.margin, note: `${formatMoney(pnl.total.grossProfit, { compact: true })} gross profit` });
    }
    const cash = cashSums.reduce((n, s) => n + num(s._sum.debit) - num(s._sum.credit), 0);
    kpis.push({ key: "cash", label: "Cash and bank", value: cash, unit: "naira", baseline: null, tone: cash < 0 ? "critical" : "neutral", href: "/admin/finance/ledger", series: series.cash, note: "Cash on hand, in transit and in the bank, per the books" });
  }
  if (ageing.receivable) {
    const r = ageing.receivable;
    kpis.push({
      key: "receivables", label: "Receivables", value: r.total, unit: "naira", baseline: null,
      tone: r.over90 > 0 ? "critical" : r.overdue > 0 ? "warning" : "neutral", href: "/admin/finance/ageing",
      series: arSeries, note: ageingNote(r, { one: "customer", many: "customers" }),
    });
  } else if (receivables.length) {
    const open = receivables.reduce((n, r) => n + num(r.totalAmount) - num(r.amountPaid), 0);
    const overdue = receivables.filter((r) => r.status === "OVERDUE").reduce((n, r) => n + num(r.totalAmount) - num(r.amountPaid), 0);
    kpis.push({
      key: "receivables", label: "Client receivables", value: open, unit: "naira", baseline: null, tone: overdue > 0 ? "warning" : "neutral", href: "/admin/finance/invoices",
      series: arSeries, note: overdue > 0 ? `${formatMoney(overdue, { compact: true })} overdue` : `${receivables.length} open invoice${receivables.length === 1 ? "" : "s"}`,
    });
  }
  if (ageing.payable) {
    const p = ageing.payable;
    kpis.push({
      key: "payables", label: "Payables", value: p.total, unit: "naira", baseline: null,
      tone: p.over90 > 0 ? "critical" : p.overdue > 0 ? "warning" : "neutral", href: "/admin/finance/ageing",
      note: ageingNote(p, { one: "supplier or transporter", many: "suppliers and transporters" }),
    });
  }

  const [exceptions, awaitingReview, fleet] = await Promise.all([
    hasStation ? listExceptions({ tenantId: scope.tenantId, userId: scope.userId, orgId: scope.orgId }, {}, now) : Promise.resolve(null),
    hasStation ? prisma.stationDay.count({ where: { tenantId: scope.tenantId, status: { in: ["SUBMITTED", "UNDER_REVIEW"] }, ...(scope.orgId ? { station: { organizationId: scope.orgId } } : {}) } }) : Promise.resolve(0),
    hasFleet ? fleetSummary(scope.tenantId, yesterday, policy.timezone, now) : Promise.resolve(null),
  ]);

  // CMD-001 sweep: measure the load against the < 2 s target (`11` §4.4); slow loads log a warning.
  const ms = Math.round(performance.now() - started);
  if (ms > LOAD_TARGET_MS) logger.warn({ tenantId: scope.tenantId, ms, hasStation, hasFleet }, "command_overview_slow");
  else logger.debug({ tenantId: scope.tenantId, ms }, "command_overview_loaded");

  return {
    loadMs: ms,
    yesterday: yesterday as BusinessDate,
    hasStation,
    hasFleet,
    hasData: hasData || (fleet?.hasData ?? false),
    stationHasData: hasData,
    kpis,
    league,
    exceptions: exceptions ? { counts: exceptions.counts, top: exceptions.items.slice(0, 5) } : null,
    approvals: { stationDays: awaitingReview, settlements: fleet?.settlementsToApprove ?? 0 },
    trips: fleet,
  };
}

/** Fleet at a glance: trucks on the road, trips finished yesterday, open incidents and documents about to block dispatch. */
async function fleetSummary(tenantId: string, yesterday: BusinessDate, timeZone: string, now: Date) {
  const start = new Date(`${yesterday}T00:00:00Z`);
  const end = new Date(start.getTime() + 86_400_000);
  // Widen by a day either side and filter in the tenant zone, so the window is the business day.
  const [inTransit, completed, settlementsToApprove, signals] = await Promise.all([
    prisma.transport.count({ where: { tenantId, status: "IN_TRANSIT" } }),
    prisma.transport.findMany({ where: { tenantId, status: "COMPLETED", completedAt: { gte: new Date(start.getTime() - 86_400_000), lt: new Date(end.getTime() + 86_400_000) } }, select: { completedAt: true, litersDelivered: true } }),
    // Q12 / Q20: driver cash settlements waiting for a second person and open disputes on approved settlements count too.
    Promise.all([
      prisma.tripSettlement.count({ where: { tenantId, status: "COMPUTED" } }),
      prisma.tripCashSettlement.count({ where: { tenantId, status: "PENDING_APPROVAL" } }),
      prisma.settlementDispute.count({ where: { tenantId, status: "OPEN" } }),
    ]).then((n) => n[0] + n[1] + n[2]),
    fleetExceptions(tenantId, now),
  ]);
  const done = completed.filter((t) => t.completedAt && businessDateOf(t.completedAt, timeZone) === yesterday);
  return {
    hasData: inTransit > 0 || done.length > 0,
    inTransit,
    completedYesterday: done.length,
    litresDeliveredYesterday: done.reduce((n, t) => n + num(t.litersDelivered), 0),
    settlementsToApprove,
    openIncidents: signals.filter((s) => s.source === "trip_incident").length,
    documents: { expired: signals.filter((s) => s.source === "document_expiry" && s.overdue).length, expiring: signals.filter((s) => s.source === "document_expiry" && !s.overdue).length },
    top: signals.sort((a, b) => Number(b.overdue) - Number(a.overdue) || a.dueAt.getTime() - b.dueAt.getTime()).slice(0, 5),
  };
}

export type CommandOverview = Awaited<ReturnType<typeof commandOverview>>;
