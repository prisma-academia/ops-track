import { prisma } from "@/lib/db/client";
import type { Cell, Sheet } from "@/lib/format/xlsx";
import { monthRange, pnlJournalLines, profitAndLoss, profitAndLossByMonth, type PnlBlock, type PnlSection } from "./pnl";

/**
 * FIN-006: the Profit & Loss page as a spreadsheet (CSV or XLSX through the
 * FIN-010 export writer).
 *
 *   summary  one row per station, trip and "not tied to a station", plus the
 *            consolidated (or organisation) total: revenue, cost of sales,
 *            gross profit, margin, expenses, net profit
 *   months   the months ending with the chosen one, consolidated or for one station
 *   lines    the journal lines behind a figure (the drill-down), up to 20,000
 */
export type PnlExportKind = "summary" | "months" | "lines";
export const PNL_EXPORT_MAX_LINES = 20_000;

const SECTION_LABEL: Record<PnlSection, string> = { revenue: "Revenue", costOfSales: "Cost of sales", operatingExpenses: "Expenses" };
const n = (v: string) => Number(v);
const blockRow = (group: string, name: string, b: PnlBlock) => [group, name, n(b.revenue), n(b.costOfSales), n(b.grossProfit), b.grossMarginPct === null ? null : Number(b.grossMarginPct), n(b.operatingExpenses), n(b.netProfit)] as const;

async function tripNames(tenantId: string, ids: string[]) {
  if (!ids.length) return new Map<string, string>();
  const trips = await prisma.transport.findMany({ where: { tenantId, id: { in: ids } }, select: { id: true, destination: true, truck: { select: { name: true } } } });
  return new Map(trips.map((t) => [t.id, `${t.truck?.name ?? "Truck"} → ${t.destination}`]));
}

export async function pnlExportSheet(input: {
  tenantId: string;
  month: string;
  kind: PnlExportKind;
  /** Limit to these stations (the active organisation). */
  stationIds?: string[];
  /** months: one station's comparison. */
  stationId?: string | null;
  /** lines: what to drill into, and which section. */
  scope?: { stationId: string } | { tripId: string } | "none" | "all";
  section?: PnlSection;
  includeTrips?: boolean;
}): Promise<Sheet> {
  const range = monthRange(input.month);
  const stations = await prisma.station.findMany({ where: { tenantId: input.tenantId, ...(input.stationIds ? { id: { in: input.stationIds } } : {}) }, select: { id: true, name: true } });
  const stationName = new Map(stations.map((s) => [s.id, s.name]));

  if (input.kind === "months") {
    const months = await profitAndLossByMonth({ tenantId: input.tenantId, month: input.month, count: 12, stationIds: input.stationId ? [input.stationId] : input.stationIds });
    return {
      name: "P&L by month",
      header: ["Month", "Scope", "Revenue", "Cost of sales", "Gross profit", "Gross margin %", "Expenses", "Net profit", "Change in net profit"],
      rows: months.map((m) => [m.month, input.stationId ? (stationName.get(input.stationId) ?? "Station") : input.stationIds ? "Organisation" : "Consolidated", n(m.revenue), n(m.costOfSales), n(m.grossProfit), m.grossMarginPct === null ? null : Number(m.grossMarginPct), n(m.operatingExpenses), n(m.netProfit), m.netChange === null ? null : n(m.netChange)]),
    };
  }

  if (input.kind === "lines") {
    const { lines, truncated } = await pnlJournalLines({ tenantId: input.tenantId, ...range, scope: input.scope ?? "all", section: input.section, stationIds: input.stationIds, limit: PNL_EXPORT_MAX_LINES, maxLimit: PNL_EXPORT_MAX_LINES });
    const trips = await tripNames(input.tenantId, [...new Set(lines.flatMap((l) => (l.tripId ? [l.tripId] : [])))]);
    const rows: Cell[][] = lines.map((l) => [
      l.businessDate, l.journalNumber, l.reversal ? "yes" : "", l.sourceType, SECTION_LABEL[l.section], l.accountCode, l.accountName, l.description, l.memo ?? "",
      l.stationId ? (stationName.get(l.stationId) ?? l.stationId) : "", l.tripId ? (trips.get(l.tripId) ?? l.tripId) : "", n(l.effect),
    ]);
    if (truncated) rows.push(["", null, "", "", "", "", "", `Only the newest ${PNL_EXPORT_MAX_LINES.toLocaleString("en-NG")} lines are included.`, "", "", "", null]);
    return { name: "P&L journal lines", header: ["Date", "Journal", "Reversal", "Source", "Section", "Account code", "Account", "Description", "Memo", "Station", "Trip", "Effect on profit"], rows };
  }

  const [byStation, byTrip, all] = await Promise.all([
    profitAndLoss({ tenantId: input.tenantId, ...range, by: "station", stationIds: input.stationIds }),
    input.includeTrips && !input.stationIds ? profitAndLoss({ tenantId: input.tenantId, ...range, by: "trip" }) : Promise.resolve(null),
    profitAndLoss({ tenantId: input.tenantId, ...range, by: "none", stationIds: input.stationIds }),
  ]);
  const trips = await tripNames(input.tenantId, (byTrip?.blocks ?? []).flatMap((b) => (b.key ? [b.key] : [])));
  const rows = [
    ...byStation.blocks.filter((b) => b.key).map((b) => blockRow("Station", stationName.get(b.key!) ?? "Other station", b)),
    ...(byTrip?.blocks ?? []).filter((b) => b.key).map((b) => blockRow("Trip", trips.get(b.key!) ?? "Trip", b)),
    ...(input.stationIds ? [] : byStation.blocks.filter((b) => !b.key).map((b) => blockRow("Not tied to a station", "Fleet and company-wide", b))),
    blockRow("Total", input.stationIds ? "Organisation" : "Consolidated", all.total),
  ];
  return { name: `P&L ${input.month}`, header: ["Group", "Name", "Revenue", "Cost of sales", "Gross profit", "Gross margin %", "Expenses", "Net profit"], rows };
}
