import { prisma } from "@/lib/db/client";
import { requireTenantPage } from "@/lib/auth/page-guards";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { DataTableToolbar } from "@/components/data-table-toolbar";
import { TransportsTable } from "./table";
import { DataTableFilterDrawer } from "@/components/data-table-filter-drawer";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ProRingStatsGrid, type ProRingStatItem } from "@/components/pro-table";
import { buildTransportSalesLossMetrics } from "@/lib/fleet/transport-row-metrics";

export default async function TransportsPage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string; to?: string; status?: string; productType?: string; minVol?: string; maxVol?: string; page?: string; take?: string }>;
}) {
  const actor = await requireTenantPage(PERMISSIONS.TENANT_FLEET_TRANSPORTS_READ.key);
  const { from, to, status, productType, minVol, maxVol, page: pageParam, take: takeParam } = await searchParams;

  const page = Math.max(1, parseInt(pageParam || "1", 10) || 1);
  const take = Math.min(100, Math.max(1, parseInt(takeParam || "25", 10) || 25));
  const skip = (page - 1) * take;

  const where: any = { tenantId: actor.tenantId };
  if (status) where.status = status;
  if (productType) where.productType = productType;
  if (minVol || maxVol) {
    where.litersCarried = {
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

  const [totalCount, transports, statsRaw] = await Promise.all([
    prisma.transport.count({ where }),
    prisma.transport.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip,
      take,
      include: {
        transporter: { select: { id: true, name: true } },
        truck: { select: { id: true, name: true, plateNumber: true, truckNumber: true } },
        driver: { select: { id: true, firstName: true, lastName: true } },
        order: { select: { id: true, reference: true, sourceDepot: true } },
        deliveries: {
          select: {
            litersDespatched: true,
            litersReceived: true,
          },
        },
        lossLogs: {
          select: {
            lossType: true,
            lostQuantity: true,
          },
        },
      },
    }),
    prisma.transport.groupBy({
      by: ["status"],
      where,
      _sum: { litersCarried: true },
      _count: { _all: true },
    }),
  ]);

  const rows = transports.map((t) => {
    const rawTransporter = (t.isOneTime ? t.oneTimeTransporterName : t.transporter?.name)?.trim();
    const transporterName =
      rawTransporter && rawTransporter.toLowerCase() !== "unknown"
        ? rawTransporter
        : "Unassigned";

    const rawTruck = (
      t.isOneTime
        ? t.oneTimeTruckPlate
        : (t.truck?.plateNumber || t.truck?.name || t.truck?.truckNumber)
    )?.trim();
    const truckName =
      rawTruck && rawTruck.toLowerCase() !== "unknown"
        ? rawTruck
        : "Unassigned";

    const rawDriver = (
      t.isOneTime
        ? t.oneTimeDriverName
        : (t.driver ? `${t.driver.firstName || ""} ${t.driver.lastName || ""}`.trim() : null)
    )?.trim();
    const driverName =
      rawDriver && rawDriver.toLowerCase() !== "unknown"
        ? rawDriver
        : null;

    const salesLoss = buildTransportSalesLossMetrics(t);

    return {
      id: t.id,
      destination: t.destination,
      sourceDepot: t.order?.sourceDepot || "Depot",
      transporterName,
      truckName,
      driverName,
      orderReference: t.order?.reference || "Unlinked",
      isUnlinked: !t.orderId,
      status: t.status,
      productType: t.productType || "-",
      salesCount: salesLoss.salesCount,
      litersSold: salesLoss.litersSold,
      litersLost: salesLoss.litersLost,
      lossBreakdown: salesLoss.lossBreakdown,
      pendingDeliveries: salesLoss.pendingDeliveries,
      litersCarried: Number(t.litersCarried),
      createdAt: t.createdAt.toISOString(),
    };
  });

  const allRows = rows;

  const totalPages = Math.ceil(totalCount / take);

  const totalVolume = statsRaw.reduce((acc, curr) => acc + Number(curr._sum.litersCarried || 0), 0);
  const inTransitCount = statsRaw
    .filter((s) => s.status === "IN_TRANSIT")
    .reduce((acc, curr) => acc + curr._count._all, 0);
  const completedCount = statsRaw
    .filter((s) => s.status === "COMPLETED")
    .reduce((acc, curr) => acc + curr._count._all, 0);
  const cancelledCount = statsRaw
    .filter((s) => s.status === "CANCELLED")
    .reduce((acc, curr) => acc + curr._count._all, 0);
  const completedVolume = statsRaw
    .filter((s) => s.status === "COMPLETED")
    .reduce((acc, curr) => acc + Number(curr._sum.litersCarried || 0), 0);

  const inTransitPct = totalCount > 0 ? (inTransitCount / totalCount) * 100 : 0;
  const completedPct = totalCount > 0 ? (completedCount / totalCount) * 100 : 0;
  const cancelledPct = totalCount > 0 ? (cancelledCount / totalCount) * 100 : 0;
  const volumeDeliveredPct = totalVolume > 0 ? (completedVolume / totalVolume) * 100 : 0;

  const badgeFor = (pct: number) =>
    pct >= 80 ? "Excellent" : pct >= 50 ? "Good" : pct >= 25 ? "Fair" : "Low";

  const ringStats: ProRingStatItem[] = [
    {
      key: "volume",
      title: "Volume Delivered",
      badge: badgeFor(volumeDeliveredPct),
      percent: volumeDeliveredPct,
      ringColor: "#0d9488",
      barColorClass: "bg-teal-600",
      primaryLabel: "Delivered",
      primaryValue: `${volumeDeliveredPct.toFixed(1)}%`,
      secondaryLabel: "Total",
      secondaryValue: `${totalVolume.toLocaleString()} L`,
      tooltip: `${completedVolume.toLocaleString()} L delivered out of ${totalVolume.toLocaleString()} L carried`,
    },
    {
      key: "inTransit",
      title: "In Transit",
      badge: inTransitCount === 0 ? "Clear" : "Active",
      percent: inTransitPct,
      ringColor: "#f59e0b",
      barColorClass: "bg-amber-500",
      primaryLabel: "On route",
      primaryValue: `${inTransitCount}`,
      secondaryLabel: "Trips",
      secondaryValue: `${totalCount}`,
      tooltip: `${inTransitCount} trucks currently in transit out of ${totalCount} trips`,
    },
    {
      key: "completed",
      title: "Completion Rate",
      badge: badgeFor(completedPct),
      percent: completedPct,
      ringColor: "#10b981",
      barColorClass: "bg-emerald-500",
      primaryLabel: "Completed",
      primaryValue: `${completedCount}`,
      secondaryLabel: "Remaining",
      secondaryValue: `${Math.max(0, totalCount - completedCount)}`,
      tooltip: `${completedCount} completed trips out of ${totalCount}`,
    },
    {
      key: "cancelled",
      title: "Cancellation Rate",
      badge: cancelledCount === 0 ? "Clean" : cancelledPct > 20 ? "High" : "Fair",
      percent: cancelledPct,
      ringColor: "#f43f5e",
      barColorClass: "bg-rose-500",
      primaryLabel: "Cancelled",
      primaryValue: `${cancelledCount}`,
      secondaryLabel: "Active",
      secondaryValue: `${Math.max(0, totalCount - cancelledCount)}`,
      tooltip: `${cancelledCount} cancelled trips out of ${totalCount}`,
    },
  ];

  return (
    <div className="space-y-4">
      <DataTableToolbar
        title="Transports"
        description="Manage active and completed truck dispatch trips."
        createHref="/admin/transports/new"
        createLabel="Add Transport"
      />

      <TooltipProvider delayDuration={200}>
        <ProRingStatsGrid items={ringStats} />
      </TooltipProvider>

      <TransportsTable
        data={allRows}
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
                  { value: "IN_TRANSIT", label: "In Transit" },
                  { value: "COMPLETED", label: "Completed" },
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
