import { prisma } from "@/lib/db/client";
import { requireTenantPage } from "@/lib/auth/page-guards";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { readOrderPnl } from "@/lib/read-models/order-pnl";
import { FleetPnlReportManager } from "./fleet-pnl-report-manager";
import { resolveReportRange, todayIn, zonedRangeBounds } from "@/lib/reports/date-range";
import { parseTenantSettings } from "@/lib/tenant/settings";

/** PERF-001 (H-3): most orders one page load may carry; the UI says when it is hit. */
const ORDER_ROW_CAP = 1000;

export default async function FleetPnlReportPage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string | string[]; to?: string | string[] }>;
}) {
  const actor = await requireTenantPage(PERMISSIONS.TENANT_FLEET_REPORTS_READ.key);
  const [tenant, params] = await Promise.all([
    prisma.tenant.findUnique({ where: { id: actor.tenantId }, select: { settingsJson: true } }),
    searchParams,
  ]);
  const timeZone = parseTenantSettings(tenant?.settingsJson).timezone;
  const range = resolveReportRange(params, todayIn(timeZone));
  const { start, endExclusive } = zonedRangeBounds(range, timeZone);

  // DM-008: one snapshot row per order (order_pnl_snapshot), bounded by order
  // creation day in the tenant's time zone. Missing or stale rows are
  // projected first, so the figures match the order's own P&L page.
  const [pnl, trucks] = await Promise.all([
    readOrderPnl(actor.tenantId, { start, endExclusive }, ORDER_ROW_CAP),
    prisma.truck.findMany({
      where: { tenantId: actor.tenantId },
      select: { id: true, name: true, plateNumber: true },
      orderBy: { plateNumber: "asc" },
    }),
  ]);

  const orderRows = pnl.summaries.map((summary) => ({
    ...summary,
    purchasePricePerLitre: summary.priceBought,
    purchaseCost: summary.priceBought * summary.litersOrdered,
    loadingCost: summary.totalLoadingCost,
  }));

  const serializedOrders = JSON.parse(JSON.stringify(orderRows));
  const serializedTrucks = JSON.parse(JSON.stringify(trucks));

  return (
    <FleetPnlReportManager
      initialOrders={serializedOrders}
      trucks={serializedTrucks}
      range={{ from: range.from, to: range.to }}
      limited={pnl.truncated ? { kind: "rows", cap: ORDER_ROW_CAP } : range.clamped ? { kind: "span" } : null}
    />
  );
}
