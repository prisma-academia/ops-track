import { prisma } from "@/lib/db/client";
import type { TenantActor } from "@/lib/auth/permissions";
import { ok } from "@/lib/api/respond";
import { resolveActiveOrgId } from "@/lib/auth/org-scope";
import { Prisma, ProductType } from "@/lib/generated/prisma/client";
import { parsePagination, buildPageMeta, parseOffsetPagination, buildOffsetPageMeta } from "@/lib/api/pagination";
import { resolveActivityLogRows } from "@/lib/activity/resolver";
import { failedActivityWhere } from "@/lib/activity/status";
import { validateStationAccess, buildStationActivityWhere } from "@/lib/station/station-activity";
import { emptyStationProductStats, mergeSalesGroupBy } from "@/lib/station/station-product-stat-groups";

/**
 * The stations dashboard figures and the station activity feeds (moved out
 * of the /api/tenant/stations routes, ARCH-003).
 */
function calcChange(curr: number, prev: number): number {
  if (prev === 0) return curr > 0 ? 1 : 0;
  return (curr - prev) / prev;
}

/** Stock, sales (with the change on the previous period) and waybill remaining/sold for ?stationId=&productType=&from=&to=. */
export async function stationStats(actor: TenantActor, request: Request) {
  const activeOrgId = await resolveActiveOrgId(actor);
  const url = new URL(request.url);

  const stationId = url.searchParams.get("stationId") || undefined;
  const productType = url.searchParams.get("productType") || undefined;
  const fromStr = url.searchParams.get("from");
  const toStr = url.searchParams.get("to");

  let fromDate = new Date();
  fromDate.setMonth(fromDate.getMonth() - 1);
  fromDate.setHours(0, 0, 0, 0);

  let toDate = new Date();
  toDate.setHours(23, 59, 59, 999);

  if (fromStr) {
    const p = new Date(fromStr);
    if (!isNaN(p.getTime())) {
      fromDate = p;
      fromDate.setHours(0, 0, 0, 0);
    }
  }

  if (toStr) {
    const p = new Date(toStr);
    if (!isNaN(p.getTime())) {
      toDate = p;
      toDate.setHours(23, 59, 59, 999);
    }
  }

  const stationWhere: Prisma.StationWhereInput = {
    tenantId: actor.tenantId,
    ...(activeOrgId ? { organizationId: activeOrgId } : {}),
  };

  // Stations list for dropdown selector
  const stations = await prisma.station.findMany({
    where: stationWhere,
    select: { id: true, name: true, code: true },
    orderBy: { name: "asc" },
  });

  // 1. Stock Level Query
  const tankWhere: Prisma.TankWhereInput = {
    tenantId: actor.tenantId,
    status: "ACTIVE",
    ...(activeOrgId ? { station: { organizationId: activeOrgId } } : {}),
  };

  if (stationId && stationId !== "ALL") {
    tankWhere.stationId = stationId;
  }

  if (productType && productType !== "ALL") {
    tankWhere.productType = productType as ProductType;
  }

  const tanks = await prisma.tank.findMany({
    where: tankWhere,
    select: {
      id: true,
      productType: true,
      currentLiters: true,
      capacity: true,
    },
  });

  let totalStockLiters = 0;
  let totalTankCapacity = 0;
  const stockByProduct: Record<string, number> = { PMS: 0, AGO: 0, DPK: 0, LPG: 0 };

  tanks.forEach((t) => {
    const liters = Number(t.currentLiters || 0);
    const cap = Number(t.capacity || 0);
    totalStockLiters += liters;
    totalTankCapacity += cap;
    if (t.productType in stockByProduct) {
      stockByProduct[t.productType] += liters;
    }
  });

  const stockUtilization = totalTankCapacity > 0 
    ? (totalStockLiters / totalTankCapacity) * 100 
    : 0;

  // 2. Sales Query
  const salesWhere: Prisma.SalesLogWhereInput = {
    tenantId: actor.tenantId,
    status: "APPROVED",
    logDate: { gte: fromDate, lte: toDate },
    ...(activeOrgId ? { station: { organizationId: activeOrgId } } : {}),
  };

  if (stationId && stationId !== "ALL") {
    salesWhere.stationId = stationId;
  }

  if (productType && productType !== "ALL") {
    salesWhere.productType = productType as ProductType;
  }

  // Previous period for trend calculation
  const periodMs = toDate.getTime() - fromDate.getTime();
  const prevToDate = new Date(fromDate.getTime() - 1);
  const prevFromDate = new Date(prevToDate.getTime() - periodMs);

  const prevSalesWhere: Prisma.SalesLogWhereInput = {
    ...salesWhere,
    logDate: { gte: prevFromDate, lte: prevToDate },
  };

  const [salesAgg, prevSalesAgg, salesByProductRows] = await Promise.all([
    prisma.salesLog.aggregate({
      where: salesWhere,
      _sum: { amountPos: true, amountTransfer: true, litersSold: true },
      _count: { id: true },
    }),
    prisma.salesLog.aggregate({
      where: prevSalesWhere,
      _sum: { amountPos: true, amountTransfer: true },
    }),
    prisma.salesLog.groupBy({
      by: ["productType"],
      where: salesWhere,
      _sum: { amountPos: true, amountTransfer: true, litersSold: true },
    }),
  ]);

  const totalSalesRevenue =
    Number(salesAgg._sum.amountPos || 0) + Number(salesAgg._sum.amountTransfer || 0);
  const prevSalesRevenue =
    Number(prevSalesAgg._sum.amountPos || 0) + Number(prevSalesAgg._sum.amountTransfer || 0);
  const totalLitersSold = Number(salesAgg._sum.litersSold || 0);
  const salesPercentageChange = calcChange(totalSalesRevenue, prevSalesRevenue);

  // 3. Waybill Remaining and Sold Query
  const waybillAllocWhere: Prisma.WaybillAllocationWhereInput = {
    tenantId: actor.tenantId,
    ...(activeOrgId ? { station: { organizationId: activeOrgId } } : {}),
  };

  if (stationId && stationId !== "ALL") {
    waybillAllocWhere.stationId = stationId;
  }

  if (productType && productType !== "ALL") {
    waybillAllocWhere.waybill = { productType: productType as ProductType };
  }

  const waybillAllocations = await prisma.waybillAllocation.findMany({
    where: waybillAllocWhere,
    select: {
      id: true,
      litersToDispense: true,
      litersReceived: true,
      status: true,
    },
  });

  let totalWaybillVolume = 0;
  waybillAllocations.forEach((a) => {
    const qty = a.litersReceived ? Number(a.litersReceived) : Number(a.litersToDispense);
    totalWaybillVolume += qty;
  });

  // Remaining on station is current stock, sold is volume delivered - current stock
  const remainingLiters = Math.max(0, totalStockLiters);
  const soldLiters = Math.max(0, totalWaybillVolume > 0 ? totalWaybillVolume - remainingLiters : totalLitersSold);
  const remainingPct = totalWaybillVolume > 0 
    ? Math.min(100, Math.max(0, (remainingLiters / totalWaybillVolume) * 100))
    : 0;
  const soldPct = totalWaybillVolume > 0
    ? Math.min(100, Math.max(0, (soldLiters / totalWaybillVolume) * 100))
    : 0;

  const productStats = emptyStationProductStats();
  productStats.stockLiters = { ...stockByProduct };
  const salesByProduct = mergeSalesGroupBy(salesByProductRows);
  productStats.salesRevenue = salesByProduct.salesRevenue;
  productStats.outstockLiters = salesByProduct.outstockLiters;

  return {
    stations,
    productStats,
    stockLevel: {
      totalLiters: totalStockLiters,
      totalCapacity: totalTankCapacity,
      utilizationPct: stockUtilization,
      byProduct: stockByProduct,
      tankCount: tanks.length,
    },
    sales: {
      totalRevenue: totalSalesRevenue,
      totalLitersSold,
      transactionCount: salesAgg._count.id || 0,
      percentageChange: salesPercentageChange,
    },
    remainingAndSold: {
      totalWaybillVolume,
      remainingLiters,
      soldLiters,
      remainingPct,
      soldPct,
      activeBatches: waybillAllocations.length,
    },
  };
}

/** Activity across the stations the caller may see, as a Response with paging meta (and counts on offset pages). */
export async function allStationsActivity(actor: TenantActor, request: Request) {
  const url = new URL(request.url);
  const action = url.searchParams.get("action");
  const date = url.searchParams.get("date");
  const from = url.searchParams.get("from");
  const to = url.searchParams.get("to");
  const userId = url.searchParams.get("userId");
  const statusFilter = url.searchParams.get("status") as
    | "SUCCESS"
    | "FAILED"
    | null;
  const useOffset = url.searchParams.has("page");

  // Resolve the user's allowed station IDs (same logic as the page)
  const userWithStations = await prisma.tenantUser.findUnique({
    where: { id: actor.userId },
    select: { stations: { select: { id: true } } },
  });

  const activeOrgId = await resolveActiveOrgId(actor);
  let allowedStationIds = userWithStations?.stations?.map((s) => s.id) || [];

  if (allowedStationIds.length === 0) {
    // User has no specific station assignments — fall back to org-scoped stations
    const orgStations = await prisma.station.findMany({
      where: {
        tenantId: actor.tenantId,
        ...(activeOrgId ? { organizationId: activeOrgId } : {}),
      },
      select: { id: true },
    });
    allowedStationIds = orgStations.map((s) => s.id);
  }

  if (allowedStationIds.length === 0) {
    // No stations at all — return empty result
    return ok([], {
      page: 1,
      pageSize: 25,
      totalCount: 0,
      totalPages: 0,
      hasNextPage: false,
      hasPreviousPage: false,
      stats: { total: 0, success: 0, failed: 0, today: 0 },
    });
  }

  const whereClause = await buildStationActivityWhere({
    actor,
    stationIds: allowedStationIds,
    action,
    date,
    from,
    to,
    userId,
    status: statusFilter,
  });

  const baseStationWhere = await buildStationActivityWhere({
    actor,
    stationIds: allowedStationIds,
  });

  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- as before the move
  let rows: any[] = [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- as before the move
  let meta: any = {};

  if (useOffset) {
    const { page, take, skip } = parseOffsetPagination(url.searchParams);
    const [totalCount, rawRows, statsTotal, failedCount, todayCount] =
      await Promise.all([
        prisma.activityLog.count({ where: whereClause }),
        prisma.activityLog.findMany({
          where: whereClause,
          orderBy: { createdAt: "desc" },
          take,
          skip,
          include: { tenant: { select: { name: true } } },
        }),
        prisma.activityLog.count({ where: baseStationWhere }),
        prisma.activityLog.count({
          where: {
            ...baseStationWhere,
            ...failedActivityWhere(),
          },
        }),
        prisma.activityLog.count({
          where: {
            ...baseStationWhere,
            createdAt: { gte: startOfToday },
          },
        }),
      ]);
    rows = rawRows;
    meta = {
      ...buildOffsetPageMeta(totalCount, page, take),
      stats: {
        total: statsTotal,
        success: Math.max(0, statsTotal - failedCount),
        failed: failedCount,
        today: todayCount,
      },
    };
  } else {
    const { cursor, take } = parsePagination(url.searchParams);
    rows = await prisma.activityLog.findMany({
      where: whereClause,
      orderBy: { createdAt: "desc" },
      take,
      ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
      include: { tenant: { select: { name: true } } },
    });
    meta = buildPageMeta(rows, take);
  }

  const mappedRows = await resolveActivityLogRows(rows);

  return ok(mappedRows, meta);
}

/** One station's activity (strict access check), as a Response with paging meta. */
export async function stationActivity(actor: TenantActor, stationId: string, request: Request) {
  // Strict access validation: asserts tenant, org, and station assignment
  await validateStationAccess(actor, stationId);

  const url = new URL(request.url);
  const action = url.searchParams.get("action");
  const date = url.searchParams.get("date");
  const from = url.searchParams.get("from");
  const to = url.searchParams.get("to");
  const userId = url.searchParams.get("userId");
  const statusFilter = url.searchParams.get("status") as "SUCCESS" | "FAILED" | null;
  const useOffset = url.searchParams.has("page");

  const whereClause = await buildStationActivityWhere({
    actor,
    stationIds: [stationId],
    action,
    date,
    from,
    to,
    userId,
    status: statusFilter,
  });

  const baseStationWhere = await buildStationActivityWhere({
    actor,
    stationIds: [stationId],
  });

  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- as before the move
  let rows: any[] = [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- as before the move
  let meta: any = {};

  if (useOffset) {
    const { page, take, skip } = parseOffsetPagination(url.searchParams);
    const [totalCount, rawRows, statsTotal, failedCount, todayCount] =
      await Promise.all([
        prisma.activityLog.count({
          where: whereClause,
        }),
        prisma.activityLog.findMany({
          where: whereClause,
          orderBy: { createdAt: "desc" },
          take,
          skip,
          include: { tenant: { select: { name: true } } },
        }),
        prisma.activityLog.count({ where: baseStationWhere }),
        prisma.activityLog.count({
          where: {
            ...baseStationWhere,
            ...failedActivityWhere(),
          },
        }),
        prisma.activityLog.count({
          where: {
            ...baseStationWhere,
            createdAt: { gte: startOfToday },
          },
        }),
      ]);
    rows = rawRows;
    meta = {
      ...buildOffsetPageMeta(totalCount, page, take),
      stats: {
        total: statsTotal,
        success: Math.max(0, statsTotal - failedCount),
        failed: failedCount,
        today: todayCount,
      },
    };
  } else {
    const { cursor, take } = parsePagination(url.searchParams);
    rows = await prisma.activityLog.findMany({
      where: whereClause,
      orderBy: { createdAt: "desc" },
      take,
      ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
      include: { tenant: { select: { name: true } } },
    });
    meta = buildPageMeta(rows, take);
  }

  const mappedRows = await resolveActivityLogRows(rows);

  return ok(mappedRows, meta);
}
