import { prisma } from "@/lib/db/client";
import { requireTenantPage } from "@/lib/auth/page-guards";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { calculateOrderPnlSummary } from "@/lib/fleet/order-pnl-summary";
import { loadOrderPnlOptionsForTenant } from "@/lib/fleet/pnl-context";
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
  const [pnlOptions, tenant, params] = await Promise.all([
    loadOrderPnlOptionsForTenant(actor.tenantId),
    prisma.tenant.findUnique({ where: { id: actor.tenantId }, select: { settingsJson: true } }),
    searchParams,
  ]);
  const timeZone = parseTenantSettings(tenant?.settingsJson).timezone;
  const range = resolveReportRange(params, todayIn(timeZone));
  const { start, endExclusive } = zonedRangeBounds(range, timeZone);

  // Bounded by order creation day in the tenant's time zone (index fleet_orders(tenantId, createdAt)).
  const fetched = await prisma.order.findMany({
    where: { tenantId: actor.tenantId, createdAt: { gte: start, lt: endExclusive } },
    orderBy: { createdAt: "desc" },
    take: ORDER_ROW_CAP + 1,
    include: {
      supplierRecord: { select: { supplierType: true } },
      transports: {
        include: {
          transporter: { select: { name: true } },
          truck: { select: { id: true, name: true, plateNumber: true } },
          lossLogs: true,
          deliveries: {
            include: {
              customer: { select: { name: true } },
              station: { select: { name: true } },
              transactions: {
                where: { type: "INFLOW" },
                select: { type: true, amount: true },
              },
            },
          },
        },
      },
    },
  });

  const truncated = fetched.length > ORDER_ROW_CAP;
  const orders = truncated ? fetched.slice(0, ORDER_ROW_CAP) : fetched;

  const orderRows = orders.map((order) => {
    const { summary } = calculateOrderPnlSummary(order, pnlOptions);
    return {
      ...summary,
      purchasePricePerLitre: summary.priceBought,
      purchaseCost: summary.priceBought * summary.litersOrdered,
      loadingCost: summary.totalLoadingCost,
    };
  });

  const trucks = await prisma.truck.findMany({
    where: { tenantId: actor.tenantId },
    select: { id: true, name: true, plateNumber: true },
    orderBy: { plateNumber: "asc" },
  });

  const serializedOrders = JSON.parse(JSON.stringify(orderRows));
  const serializedTrucks = JSON.parse(JSON.stringify(trucks));

  return (
    <FleetPnlReportManager
      initialOrders={serializedOrders}
      trucks={serializedTrucks}
      range={{ from: range.from, to: range.to }}
      limited={truncated ? { kind: "rows", cap: ORDER_ROW_CAP } : range.clamped ? { kind: "span" } : null}
    />
  );
}
