import { prisma } from "@/lib/db/client";
import { FORECAST_DEFAULTS, forecastTank } from "@/lib/shared/forecast";
import { addDays, businessDateOf, fromDbDate, toDbDate, type BusinessDate } from "@/lib/shared/time";
import { getTenantPolicy } from "@/lib/tenant/policy";

/**
 * INV-004 (US-5.5, AX-4): the worker's tank forecast. Sales per tank come
 * from the sales logs of the last 28 days (attributed to a tank through the
 * dip closing they came from; a manual log goes to the station's only tank of
 * that product). The numbers and their plain-language basis are stored in
 * `tank_forecasts`, one row per tank, replaced on every run. The LLM part of
 * AX-4 (explaining, drafting the order) is not used: the basis is a template.
 */

const n = (v: unknown) => Number(v ?? 0);

/** Recompute the forecasts of one tenant (optionally one station). */
export async function refreshTankForecasts(tenantId: string, opts: { stationId?: string | null; now?: Date } = {}) {
  const now = opts.now ?? new Date();
  const policy = await getTenantPolicy(tenantId, now);
  const today = businessDateOf(now, policy.timezone);
  const from = addDays(today, -FORECAST_DEFAULTS.windowDays);
  const stationWhere = opts.stationId ? { id: opts.stationId } : {};
  const stations = await prisma.station.findMany({
    where: { tenantId, ...stationWhere },
    select: { id: true, tanks: { where: { status: "ACTIVE" }, select: { id: true, name: true, productType: true, capacity: true, currentLiters: true } } },
  });
  const stationIds = stations.map((s) => s.id);
  if (!stationIds.length) return { tanks: 0 };
  const logs = await prisma.salesLog.findMany({
    where: { tenantId, stationId: { in: stationIds }, isDebtRepayment: false, status: { not: "REJECTED" }, logDate: { gte: toDbDate(from), lt: toDbDate(today) } },
    select: { stationId: true, productType: true, litersSold: true, logDate: true, dippingClosing: { select: { session: { select: { tankId: true } } } } },
  });

  let written = 0;
  for (const station of stations) {
    const mine = logs.filter((l) => l.stationId === station.id);
    const tradingDays = [...new Set(mine.map((l) => fromDbDate(l.logDate)))].sort() as BusinessDate[];
    const onlyTank = new Map<string, string | null>();
    for (const t of station.tanks) onlyTank.set(t.productType, onlyTank.has(t.productType) ? null : t.id);
    const byTank = new Map<string, Map<BusinessDate, number>>();
    for (const l of mine) {
      const tankId = l.dippingClosing?.session.tankId ?? onlyTank.get(l.productType) ?? null;
      if (!tankId) continue;
      const day = fromDbDate(l.logDate);
      const m = byTank.get(tankId) ?? byTank.set(tankId, new Map()).get(tankId)!;
      m.set(day, (m.get(day) ?? 0) + n(l.litersSold));
    }
    for (const tank of station.tanks) {
      const sales = byTank.get(tank.id) ?? new Map<BusinessDate, number>();
      // Trading days of this product's tank: days the station sold anything and this tank had sales
      // at least once in the window (a tank that sold nothing all window has none).
      const days = sales.size ? tradingDays : [];
      const f = forecastTank({ sales, tradingDays: days, today, currentLiters: n(tank.currentLiters), capacity: n(tank.capacity), product: tank.productType, tankName: tank.name });
      const data = {
        tenantId,
        stationId: station.id,
        productType: tank.productType,
        computedAt: now,
        sampleDays: f.sampleDays,
        avgDailyLitres: f.avgDailyLitres,
        weekdayFactors: f.weekdayFactors,
        currentLiters: n(tank.currentLiters),
        capacity: n(tank.capacity),
        daysOfCover: f.daysOfCover,
        runOutAt: f.runOutAt ? toDbDate(f.runOutAt) : null,
        reorderLitres: f.reorderLitres,
        orderBy: f.orderBy ? toDbDate(f.orderBy) : null,
        urgency: f.urgency,
        basis: f.basis,
      };
      await prisma.tankForecast.upsert({ where: { tankId: tank.id }, create: { tankId: tank.id, ...data }, update: data });
      written++;
    }
  }
  return { tanks: written };
}

/** Job: every tenant with active station tanks. */
export async function refreshAllTankForecasts(now = new Date()) {
  const tenants = await prisma.tank.findMany({ where: { status: "ACTIVE" }, distinct: ["tenantId"], select: { tenantId: true } });
  let tanks = 0;
  let failed = 0;
  for (const t of tenants) {
    try {
      tanks += (await refreshTankForecasts(t.tenantId, { now })).tanks;
    } catch {
      failed++;
    }
  }
  return { tenants: tenants.length, tanks, failed };
}

/** Stored forecasts for the screen, most urgent first; computed on the spot when the tenant has none yet. */
export async function tankForecasts(tenantId: string, opts: { stationId?: string | null } = {}) {
  const where = { tenantId, ...(opts.stationId ? { stationId: opts.stationId } : {}), tank: { status: "ACTIVE" as const } };
  let rows = await prisma.tankForecast.findMany({ where, include: { tank: { select: { name: true } }, station: { select: { name: true } } } });
  if (!rows.length) {
    await refreshTankForecasts(tenantId, { stationId: opts.stationId });
    rows = await prisma.tankForecast.findMany({ where, include: { tank: { select: { name: true } }, station: { select: { name: true } } } });
  }
  const rank = { HIGH: 0, LOW: 1, NONE: 2, NO_DATA: 3 } as Record<string, number>;
  return rows
    .map((r) => ({
      tankId: r.tankId,
      tank: r.tank.name,
      stationId: r.stationId,
      station: r.station.name,
      product: r.productType,
      computedAt: r.computedAt,
      sampleDays: r.sampleDays,
      avgDailyLitres: n(r.avgDailyLitres),
      weekdayFactors: (Array.isArray(r.weekdayFactors) ? r.weekdayFactors : []) as number[],
      currentLiters: n(r.currentLiters),
      capacity: n(r.capacity),
      daysOfCover: r.daysOfCover == null ? null : n(r.daysOfCover),
      runOutAt: r.runOutAt ? fromDbDate(r.runOutAt) : null,
      reorderLitres: r.reorderLitres == null ? null : n(r.reorderLitres),
      orderBy: r.orderBy ? fromDbDate(r.orderBy) : null,
      urgency: r.urgency,
      basis: r.basis,
    }))
    .sort((a, b) => (rank[a.urgency] ?? 9) - (rank[b.urgency] ?? 9) || (a.daysOfCover ?? 1e9) - (b.daysOfCover ?? 1e9));
}
