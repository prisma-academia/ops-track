import { prisma } from "@/lib/db/client";
import { requireTenantPage } from "@/lib/auth/page-guards";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { DataTableToolbar } from "@/components/data-table-toolbar";
import { OrdersTable } from "./table";
import { DataTableFilterDrawer } from "@/components/data-table-filter-drawer";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ProRingStatsGrid, type ProRingStatItem } from "@/components/pro-table";
import {
  soldVolumeBreakdown,
  sumLitersSoldFromTransports,
  sumOrderLossLiters,
} from "@/lib/fleet/order-volume-metrics";

export default async function OrdersPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; productType?: string; depot?: string; minVol?: string; maxVol?: string; from?: string; to?: string; page?: string; take?: string }>;
}) {
  const actor = await requireTenantPage(PERMISSIONS.TENANT_FLEET_ORDERS_READ.key);
  const { status, productType, depot, minVol, maxVol, from, to, page: pageParam, take: takeParam } = await searchParams;

  const page = Math.max(1, parseInt(pageParam || "1", 10) || 1);
  const take = Math.min(100, Math.max(1, parseInt(takeParam || "25", 10) || 25));
  const skip = (page - 1) * take;

  const where: any = { tenantId: actor.tenantId };
  if (status) where.status = status;
  if (productType) where.productType = productType;
  if (depot) where.sourceDepot = depot;
  if (minVol || maxVol) {
    where.litersOrdered = {
      ...(minVol ? { gte: Number(minVol) } : {}),
      ...(maxVol ? { lte: Number(maxVol) } : {}),
    };
  }
  if (from || to) {
    where.createdAt = {
      ...(from ? { gte: new Date(from) } : {}),
      ...(to ? { lte: new Date(new Date(to).setHours(23, 59, 59, 999)) } : {}),
    };
  }

  // Get distinct depots for combobox
  const depots = await prisma.order.findMany({
    where: { tenantId: actor.tenantId, sourceDepot: { not: null } },
    select: { sourceDepot: true },
    distinct: ["sourceDepot"],
    orderBy: { sourceDepot: "asc" },
  });
  const depotOptions = depots
    .filter(d => !!d.sourceDepot)
    .map(d => ({ value: d.sourceDepot as string, label: d.sourceDepot as string }));

  const [totalCount, orders, allOrdersSummary] = await Promise.all([
    prisma.order.count({ where }),
    prisma.order.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip,
      take,
      include: {
        _count: {
          select: {
            transports: true,
          },
        },
        transports: {
          where: { status: { not: "CANCELLED" } },
          select: {
            status: true,
            litersCarried: true,
            litersDelivered: true,
            litersLost: true,
            lossLogs: {
              select: { lostQuantity: true, lossType: true },
            },
            deliveries: {
              select: {
                litersDespatched: true,
                litersReceived: true,
              },
            },
          },
        },
      },
    }),
    prisma.order.findMany({
      where,
      select: {
        id: true,
        litersOrdered: true,
        status: true,
        transports: {
          where: { status: { not: "CANCELLED" } },
          select: {
            litersCarried: true,
          },
        },
      },
    }),
  ]);

  const totalVolume = allOrdersSummary.reduce((acc, curr) => acc + Number(curr.litersOrdered || 0), 0);
  const totalRemaining = allOrdersSummary.reduce((acc, curr) => {
    const lifted = curr.transports.reduce((sum, t) => sum + Number(t.litersCarried || 0), 0);
    return acc + Math.max(0, Number(curr.litersOrdered || 0) - lifted);
  }, 0);
  const pendingOrders = allOrdersSummary.filter(s => s.status === "PENDING").length;
  const pendingVolume = allOrdersSummary.filter(s => s.status === "PENDING").reduce((acc, curr) => acc + Number(curr.litersOrdered || 0), 0);
  const activeOrders = allOrdersSummary.filter(s => ["DRAFT", "PENDING", "CONFIRMED", "ASSIGNED", "IN_TRANSIT", "DELIVERED"].includes(s.status)).length;
  const completedOrders = allOrdersSummary.filter(s => s.status === "COMPLETED").length;

  const rows = orders.map((o) => {
    const litersOrdered = Number(o.litersOrdered);
    const litersLifted = o.transports.reduce((sum, t) => sum + Number(t.litersCarried || 0), 0);
    const litersRemaining = Math.max(0, litersOrdered - litersLifted);
    const fulfillmentProgress =
      litersOrdered > 0 ? Math.min(100, Math.round((litersLifted / litersOrdered) * 100)) : 0;
    const litersSold = Math.min(litersOrdered, sumLitersSoldFromTransports(o.transports));
    const litersLost = sumOrderLossLiters(o.transports);
    const volume = soldVolumeBreakdown(litersOrdered, litersSold, litersLost);

    return {
      id: o.id,
      reference: o.reference || "-",
      sourceDepot: o.sourceDepot,
      supplier: o.supplier,
      productType: o.productType,
      litersOrdered,
      litersLifted,
      litersRemaining,
      litersSold: volume.sold,
      litersLost: volume.loss,
      soldRemaining: volume.remainingToSell,
      fulfillmentProgress,
      soldProgress: volume.soldProgress,
      lossProgress: volume.lossProgress,
      remainingToSellProgress: volume.remainingProgress,
      pricePerLitre: Number(o.pricePerLitre),
      totalCost: (Number(o.pricePerLitre) + Number(o.loadingCostPerLitre)) * litersOrdered,
      status: o.status,
      transportCount: o._count.transports,
      createdAt: o.createdAt.toISOString(),
    };
  });

  const totalPages = Math.ceil(totalCount / take);

  const totalOrdersCount = allOrdersSummary.length;
  const totalLifted = Math.max(0, totalVolume - totalRemaining);
  const liftedPct = totalVolume > 0 ? (totalLifted / totalVolume) * 100 : 0;
  const remainingPct = totalVolume > 0 ? (totalRemaining / totalVolume) * 100 : 0;
  const pendingPct = totalOrdersCount > 0 ? (pendingOrders / totalOrdersCount) * 100 : 0;
  const activePct = totalOrdersCount > 0 ? (activeOrders / totalOrdersCount) * 100 : 0;
  const completedPct = totalOrdersCount > 0 ? (completedOrders / totalOrdersCount) * 100 : 0;

  const badgeFor = (pct: number) =>
    pct >= 80 ? "Excellent" : pct >= 50 ? "Good" : pct >= 25 ? "Fair" : "Low";

  const ringStats: ProRingStatItem[] = [
    {
      key: "volume",
      title: "Lift Progress",
      badge: badgeFor(liftedPct),
      percent: liftedPct,
      ringColor: "#0d9488",
      barColorClass: "bg-teal-600",
      primaryLabel: "Lifted",
      primaryValue: `${liftedPct.toFixed(1)}%`,
      secondaryLabel: "Remaining",
      secondaryValue: `${remainingPct.toFixed(1)}%`,
      tooltip: `${totalLifted.toLocaleString()} L lifted of ${totalVolume.toLocaleString()} L ordered`,
    },
    {
      key: "pending",
      title: "Pending Rate",
      badge: pendingOrders === 0 ? "Clear" : pendingPct > 40 ? "High" : "Good",
      percent: pendingPct,
      ringColor: "#f59e0b",
      barColorClass: "bg-amber-500",
      primaryLabel: "Pending",
      primaryValue: `${pendingPct.toFixed(1)}%`,
      secondaryLabel: "Orders",
      secondaryValue: `${pendingOrders}`,
      tooltip: `${pendingOrders} pending orders (${pendingVolume.toLocaleString()} L)`,
    },
    {
      key: "active",
      title: "Active Orders",
      badge: badgeFor(activePct),
      percent: activePct,
      ringColor: "#ea580c",
      barColorClass: "bg-orange-500",
      primaryLabel: "Active",
      primaryValue: `${activePct.toFixed(1)}%`,
      secondaryLabel: "Count",
      secondaryValue: `${activeOrders}`,
      tooltip: `${activeOrders} active orders out of ${totalOrdersCount}`,
    },
    {
      key: "completed",
      title: "Completion Rate",
      badge: badgeFor(completedPct),
      percent: completedPct,
      ringColor: "#10b981",
      barColorClass: "bg-emerald-500",
      primaryLabel: "Completed",
      primaryValue: `${completedPct.toFixed(1)}%`,
      secondaryLabel: "Orders",
      secondaryValue: `${completedOrders}`,
      tooltip: `${completedOrders} completed orders out of ${totalOrdersCount}`,
    },
  ];

  return (
    <div className="space-y-4">
      <DataTableToolbar
        title="Procurement Orders"
        createHref="/admin/orders/new"
        createLabel="Add Order"
        description="Manage bulk procurement from NNPC and private depots."
      />

      <TooltipProvider delayDuration={200}>
        <ProRingStatsGrid items={ringStats} />
      </TooltipProvider>

      <OrdersTable
        data={rows}
        serverPagination={{
          page,
          pageSize: take,
          totalCount,
          totalPages,
          hasNextPage: page < totalPages,
          hasPreviousPage: page > 1,
        }}
        filterNode={
          <DataTableFilterDrawer
            triggerVariant="default"
            filters={[
              {
                type: "select",
                paramName: "status",
                label: "Status",
                options: [
                  { value: "PENDING", label: "Pending" },
                  { value: "CONFIRMED", label: "Confirmed" },
                  { value: "CANCELLED", label: "Cancelled" },
                ],
              },
              {
                type: "select",
                paramName: "productType",
                label: "Product Type",
                options: [
                  { value: "PMS", label: "PMS (Petrol)" },
                  { value: "AGO", label: "AGO (Diesel)" },
                  { value: "DPK", label: "DPK (Kerosene)" },
                  { value: "LPG", label: "LPG (Gas)" },
                ],
              },
              {
                type: "combobox",
                paramName: "depot",
                label: "Source Depot",
                options: depotOptions,
              },
              {
                type: "number-range",
                label: "Volume Range (Liters)",
                fromParam: "minVol",
                toParam: "maxVol",
              },
              {
                type: "date-range",
                label: "Date Range",
                fromParam: "from",
                toParam: "to",
              },
            ]}
          />
        }
      />
    </div>
  );
}
