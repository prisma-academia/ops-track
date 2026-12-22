import { prisma } from "@/lib/db/client";
import { jobsTimezone } from "@/lib/jobs/schedule";

/**
 * AX-1: deterministic fact sheet for one tenant and one business date
 * (local date in JOBS_TZ, default Africa/Lagos). Every number the brief may
 * mention is here, already formatted in a `display` string. Run in platform
 * context; every query filters by tenantId explicitly.
 */
export type BriefFacts = {
  tenantName: string;
  forDate: string;
  station: null | {
    revenue: Money;
    litres: Qty;
    salesEntries: number;
    vsSevenDayAverage: Pct | null;
    byStation: Array<{ station: string; revenue: Money; litres: Qty }>;
    byProduct: Array<{ product: string; litres: Qty; revenue: Money }>;
    lowStock: Array<{ station: string; product: string; percentFull: Pct; litres: Qty; daysOfCover: Num | null }>;
    pendingSalesApprovals: number;
    expenses: Money;
    pendingExpenseApprovals: number;
  };
  fleet: null | {
    deliveries: number;
    litresDespatched: Qty;
    outstandingReceivables: Money;
    unpaidDeliveries: number;
  };
  hasActivity: boolean;
};
type Money = { value: number; display: string };
type Qty = { value: number; display: string };
type Pct = { value: number; display: string };
type Num = { value: number; display: string };

const n0 = new Intl.NumberFormat("en-NG", { maximumFractionDigits: 0 });
export const money = (v: number): Money => ({ value: Math.round(v), display: `₦${n0.format(Math.round(v))}` });
export const litres = (v: number): Qty => ({ value: Math.round(v), display: `${n0.format(Math.round(v))} L` });
export const pct = (v: number): Pct => ({ value: Math.round(v), display: `${Math.round(v)}%` });
const num1 = (v: number): Num => ({ value: Math.round(v * 10) / 10, display: (Math.round(v * 10) / 10).toString() });
const dec = (d: unknown) => Number(d ?? 0);

/** UTC instant of local midnight at the start of `date` (YYYY-MM-DD) in `tz`. */
export function zonedMidnight(date: string, tz = jobsTimezone()): Date {
  const [y, m, d] = date.split("-").map(Number);
  const guess = Date.UTC(y, m - 1, d);
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(guess));
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  const localAsUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"));
  return new Date(guess - (localAsUtc - guess));
}

export function previousLocalDate(now: Date, tz = jobsTimezone()): string {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

const DAY = 86_400_000;

export async function buildBriefFacts(tenantId: string, forDate: string): Promise<BriefFacts | null> {
  const tenant = await prisma.tenant.findUnique({ where: { id: tenantId }, select: { name: true, activeModules: true } });
  if (!tenant) return null;
  // Timestamp columns (createdAt) use the local day's instants; SalesLog.logDate is a
  // calendar DATE column, so it is filtered by UTC-midnight date values instead.
  const from = zonedMidnight(forDate);
  const to = new Date(from.getTime() + DAY);
  const day0 = new Date(`${forDate}T00:00:00Z`);
  const day1 = new Date(day0.getTime() + DAY);
  const week0 = new Date(day0.getTime() - 7 * DAY);
  const facts: BriefFacts = { tenantName: tenant.name, forDate, station: null, fleet: null, hasActivity: false };

  if (tenant.activeModules.includes("STATION")) {
    const [day, week, stations, tanks, pendingSales, expenses, pendingExpenses] = await Promise.all([
      prisma.salesLog.findMany({
        where: { tenantId, logDate: { gte: day0, lt: day1 }, status: { not: "REJECTED" } },
        select: { stationId: true, productType: true, litersSold: true, pricePerLiter: true },
      }),
      prisma.salesLog.findMany({
        where: { tenantId, logDate: { gte: week0, lt: day0 }, status: { not: "REJECTED" } },
        select: { stationId: true, productType: true, litersSold: true, pricePerLiter: true },
      }),
      prisma.station.findMany({ where: { tenantId }, select: { id: true, name: true } }),
      prisma.tank.findMany({ where: { tenantId, status: "ACTIVE" }, select: { stationId: true, productType: true, capacity: true, currentLiters: true } }),
      prisma.salesLog.count({ where: { tenantId, status: "PENDING", logDate: { gte: new Date(day0.getTime() - 30 * DAY), lt: day1 } } }),
      prisma.expense.aggregate({ where: { tenantId, context: "STATION", createdAt: { gte: from, lt: to }, status: { not: "REJECTED" } }, _sum: { amount: true } }),
      prisma.expense.count({ where: { tenantId, status: "PENDING" } }),
    ]);
    const name = new Map(stations.map((s) => [s.id, s.name]));
    const rev = (r: { litersSold: unknown; pricePerLiter: unknown }) => dec(r.litersSold) * dec(r.pricePerLiter);
    const totalRev = day.reduce((a, r) => a + rev(r), 0);
    const totalL = day.reduce((a, r) => a + dec(r.litersSold), 0);
    const weekAvg = week.reduce((a, r) => a + rev(r), 0) / 7;

    const byStation = new Map<string, { rev: number; l: number }>();
    const byProduct = new Map<string, { rev: number; l: number }>();
    for (const r of day) {
      const s = byStation.get(r.stationId) ?? { rev: 0, l: 0 };
      s.rev += rev(r);
      s.l += dec(r.litersSold);
      byStation.set(r.stationId, s);
      const p = byProduct.get(r.productType) ?? { rev: 0, l: 0 };
      p.rev += rev(r);
      p.l += dec(r.litersSold);
      byProduct.set(r.productType, p);
    }
    // Days of cover per station+product: stock on hand / average daily litres sold over the last 7 days.
    const weekL = new Map<string, number>();
    for (const r of week) weekL.set(`${r.stationId}:${r.productType}`, (weekL.get(`${r.stationId}:${r.productType}`) ?? 0) + dec(r.litersSold));
    const stock = new Map<string, { cap: number; cur: number }>();
    for (const t of tanks) {
      const k = `${t.stationId}:${t.productType}`;
      const s = stock.get(k) ?? { cap: 0, cur: 0 };
      s.cap += dec(t.capacity);
      s.cur += dec(t.currentLiters);
      stock.set(k, s);
    }
    const lowStock = [...stock.entries()]
      .filter(([, s]) => s.cap > 0 && s.cur / s.cap < 0.25)
      .map(([k, s]) => {
        const [stationId, product] = k.split(":");
        const avg = (weekL.get(k) ?? 0) / 7;
        return { station: name.get(stationId) ?? "Station", product, percentFull: pct((s.cur / s.cap) * 100), litres: litres(s.cur), daysOfCover: avg > 0 ? num1(s.cur / avg) : null };
      })
      .sort((a, b) => a.percentFull.value - b.percentFull.value)
      .slice(0, 5);

    facts.station = {
      revenue: money(totalRev),
      litres: litres(totalL),
      salesEntries: day.length,
      vsSevenDayAverage: weekAvg > 0 ? pct(((totalRev - weekAvg) / weekAvg) * 100) : null,
      byStation: [...byStation.entries()]
        .map(([id, v]) => ({ station: name.get(id) ?? "Station", revenue: money(v.rev), litres: litres(v.l) }))
        .sort((a, b) => b.revenue.value - a.revenue.value)
        .slice(0, 5),
      byProduct: [...byProduct.entries()].map(([product, v]) => ({ product, litres: litres(v.l), revenue: money(v.rev) })).sort((a, b) => b.revenue.value - a.revenue.value),
      lowStock,
      pendingSalesApprovals: pendingSales,
      expenses: money(dec(expenses._sum.amount)),
      pendingExpenseApprovals: pendingExpenses,
    };
    if (day.length || lowStock.length || pendingSales) facts.hasActivity = true;
  }

  if (tenant.activeModules.includes("FLEET")) {
    const [today, open] = await Promise.all([
      prisma.delivery.findMany({ where: { tenantId, createdAt: { gte: from, lt: to } }, select: { litersDespatched: true } }),
      prisma.delivery.findMany({ where: { tenantId, status: { not: "CLEARED" } }, select: { totalExpectedAmount: true, paymentReceived: true } }),
    ]);
    const outstanding = open.reduce((a, d) => a + Math.max(0, dec(d.totalExpectedAmount) - dec(d.paymentReceived)), 0);
    facts.fleet = {
      deliveries: today.length,
      litresDespatched: litres(today.reduce((a, d) => a + dec(d.litersDespatched), 0)),
      outstandingReceivables: money(outstanding),
      unpaidDeliveries: open.length,
    };
    if (today.length || open.length) facts.hasActivity = true;
  }
  return facts;
}
