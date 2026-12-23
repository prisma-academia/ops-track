import { prisma } from "@/lib/db/client";

/**
 * FLT-009 (US-9.6, `13` F6): lane intelligence from the trip timestamps
 * (FLT-002 milestones): transit, waiting, turnaround, demurrage and loss per
 * lane, truck, transporter and driver, with the trips that stand out.
 *
 *   depot wait   dispatched → loaded
 *   transit      departed (or loaded, or dispatched) → arrived
 *   dwell        arrived → completed (waiting to discharge)
 *   turnaround   dispatched → completed
 *   demurrage    dwell beyond the lane's free hours, charged per day at the
 *                lane's rate (DEFAULT_DEMURRAGE_FREE_HOURS when the lane has none)
 *   loss         logged losses + drops received short (despatched − received − returned)
 *
 * A trip is an outlier when its transit takes over 1.5 × the lane's standard
 * time (or, without one, 1.5 × the lane's median), or it lost over 0.5 %.
 */

export const DEFAULT_DEMURRAGE_FREE_HOURS = 24;
export const OUTLIER_TRANSIT_FACTOR = 1.5;
export const OUTLIER_LOSS_PCT = 0.5;

const H = 3_600_000;
const r1 = (n: number) => Math.round(n * 10) / 10;
const r2 = (n: number) => Math.round(n * 100) / 100;
const hours = (a: Date | null, b: Date | null) => (a && b && b >= a ? (b.getTime() - a.getTime()) / H : null);

export type LaneTripInput = {
  id: string;
  status: string;
  createdAt: Date;
  loadedAt: Date | null;
  departedAt: Date | null;
  arrivedAt: Date | null;
  completedAt: Date | null;
  litersCarried: number;
  litersLost: number;
  shortLitres: number;
  lane: { id: string; label: string; standardTransitHours: number | null; distanceKm: number | null; freeHours: number | null; ratePerDay: number | null } | null;
  laneFallback: string;
  truck: { id: string; name: string } | null;
  transporter: { id: string; name: string } | null;
  driver: { id: string; name: string } | null;
};

export function median(values: number[]): number | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** Per-trip figures. */
export function tripMetrics(t: LaneTripInput) {
  const depotWaitH = hours(t.createdAt, t.loadedAt);
  const transitH = hours(t.departedAt ?? t.loadedAt ?? t.createdAt, t.arrivedAt);
  const dwellH = hours(t.arrivedAt, t.completedAt);
  const turnaroundH = hours(t.createdAt, t.completedAt);
  const freeH = t.lane?.freeHours ?? DEFAULT_DEMURRAGE_FREE_HOURS;
  const demurrageH = dwellH === null ? 0 : Math.max(0, dwellH - freeH);
  const demurrageCost = (demurrageH / 24) * (t.lane?.ratePerDay ?? 0);
  const lossLitres = t.litersLost + t.shortLitres;
  const lossPct = t.litersCarried > 0 ? (lossLitres / t.litersCarried) * 100 : 0;
  return { depotWaitH, transitH, dwellH, turnaroundH, demurrageH, demurrageCost, lossLitres, lossPct };
}

type Metrics = ReturnType<typeof tripMetrics>;
type Row = LaneTripInput & { m: Metrics };

const avg = (xs: (number | null)[]) => {
  const v = xs.filter((x): x is number => x !== null);
  return v.length ? r1(v.reduce((s, x) => s + x, 0) / v.length) : null;
};

function summarise(rows: Row[], outliers: Set<string>) {
  const carried = rows.reduce((s, r) => s + r.litersCarried, 0);
  const lost = rows.reduce((s, r) => s + r.m.lossLitres, 0);
  return {
    trips: rows.length,
    avgDepotWaitH: avg(rows.map((r) => r.m.depotWaitH)),
    avgTransitH: avg(rows.map((r) => r.m.transitH)),
    medianTransitH: (() => { const m = median(rows.map((r) => r.m.transitH).filter((x): x is number => x !== null)); return m === null ? null : r1(m); })(),
    avgDwellH: avg(rows.map((r) => r.m.dwellH)),
    avgTurnaroundH: avg(rows.map((r) => r.m.turnaroundH)),
    demurrageH: r1(rows.reduce((s, r) => s + r.m.demurrageH, 0)),
    demurrageCost: r2(rows.reduce((s, r) => s + r.m.demurrageCost, 0)),
    litresCarried: r2(carried),
    lossLitres: r2(lost),
    lossPct: carried > 0 ? r2((lost / carried) * 100) : 0,
    outliers: rows.filter((r) => outliers.has(r.id)).length,
  };
}

function group<K extends string>(rows: Row[], keyOf: (r: Row) => { key: K; label: string } | null) {
  const map = new Map<string, { key: string; label: string; rows: Row[] }>();
  for (const r of rows) {
    const k = keyOf(r);
    if (!k) continue;
    const g = map.get(k.key) ?? { key: k.key, label: k.label, rows: [] };
    g.rows.push(r);
    map.set(k.key, g);
  }
  return [...map.values()];
}

/** Pure: lane, truck, transporter and driver figures for finished trips, plus trips waiting at the destination now. */
export function buildLaneAnalytics(trips: LaneTripInput[], window: { from: Date; to: Date }, now: Date) {
  const finished: Row[] = trips.filter((t) => t.status === "COMPLETED" || t.status === "LOSS").map((t) => ({ ...t, m: tripMetrics(t) }));

  // Benchmarks per lane: its standard time, else the median of its trips.
  const laneKey = (r: LaneTripInput) => r.lane?.id ?? `text:${r.laneFallback.toLowerCase()}`;
  const benchmark = new Map<string, number | null>();
  for (const g of group(finished, (r) => ({ key: laneKey(r), label: "" }))) {
    const std = g.rows[0].lane?.standardTransitHours ?? null;
    benchmark.set(g.key, std ?? median(g.rows.map((r) => r.m.transitH).filter((x): x is number => x !== null)));
  }
  const outlierReasons = new Map<string, string[]>();
  for (const r of finished) {
    const reasons: string[] = [];
    const b = benchmark.get(laneKey(r));
    if (b && r.m.transitH !== null && r.m.transitH > b * OUTLIER_TRANSIT_FACTOR) reasons.push(`transit ${r1(r.m.transitH)} h vs ${r1(b)} h normal`);
    if (r.m.lossPct > OUTLIER_LOSS_PCT) reasons.push(`lost ${r2(r.m.lossPct)} %`);
    if (r.m.demurrageH > 0) reasons.push(`${r1(r.m.demurrageH)} h demurrage`);
    if (reasons.length && !(reasons.length === 1 && r.m.demurrageH > 0)) outlierReasons.set(r.id, reasons);
  }
  const outliers = new Set(outlierReasons.keys());

  const lanes = group(finished, (r) => ({ key: laneKey(r), label: r.lane?.label ?? r.laneFallback })).map((g) => {
    const lane = g.rows[0].lane;
    return {
      key: g.key,
      laneId: lane?.id ?? null,
      label: g.label,
      distanceKm: lane?.distanceKm ?? null,
      standardTransitHours: lane?.standardTransitHours ?? null,
      freeHours: lane?.freeHours ?? null,
      ratePerDay: lane?.ratePerDay ?? null,
      ...summarise(g.rows, outliers),
    };
  }).sort((a, b) => b.trips - a.trips);

  const windowH = Math.max(1, (window.to.getTime() - window.from.getTime()) / H);
  const busyHours = (rs: Row[]) =>
    rs.reduce((s, r) => {
      const start = Math.max(r.createdAt.getTime(), window.from.getTime());
      const end = Math.min((r.completedAt ?? now).getTime(), window.to.getTime());
      return s + Math.max(0, end - start) / H;
    }, 0);
  const trucks = group(finished, (r) => (r.truck ? { key: r.truck.id, label: r.truck.name } : null))
    .map((g) => ({ key: g.key, label: g.label, utilisationPct: Math.min(100, r1((busyHours(g.rows) / windowH) * 100)), ...summarise(g.rows, outliers) }))
    .sort((a, b) => b.trips - a.trips);
  const transporters = group(finished, (r) => (r.transporter ? { key: r.transporter.id, label: r.transporter.name } : null))
    .map((g) => ({ key: g.key, label: g.label, ...summarise(g.rows, outliers) }))
    .sort((a, b) => b.trips - a.trips);
  const drivers = group(finished, (r) => (r.driver ? { key: r.driver.id, label: r.driver.name } : null))
    .map((g) => ({ key: g.key, label: g.label, ...summarise(g.rows, outliers) }))
    .sort((a, b) => b.trips - a.trips);

  const outlierTrips = finished
    .filter((r) => outliers.has(r.id))
    .map((r) => ({ id: r.id, lane: r.lane?.label ?? r.laneFallback, truck: r.truck?.name ?? null, driver: r.driver?.name ?? null, completedAt: r.completedAt?.toISOString() ?? null, reasons: outlierReasons.get(r.id)! }))
    .slice(0, 50);

  // The demurrage clock on trips that arrived and are still waiting to discharge.
  const waiting = trips
    .filter((t) => t.status === "IN_TRANSIT" && t.arrivedAt)
    .map((t) => {
      const waitedH = (now.getTime() - t.arrivedAt!.getTime()) / H;
      const freeH = t.lane?.freeHours ?? DEFAULT_DEMURRAGE_FREE_HOURS;
      const overH = Math.max(0, waitedH - freeH);
      return { id: t.id, lane: t.lane?.label ?? t.laneFallback, truck: t.truck?.name ?? null, arrivedAt: t.arrivedAt!.toISOString(), waitedH: r1(waitedH), freeH, demurrageH: r1(overH), demurrageCost: r2((overH / 24) * (t.lane?.ratePerDay ?? 0)) };
    })
    .sort((a, b) => b.waitedH - a.waitedH);

  return { totals: summarise(finished, outliers), lanes, trucks, transporters, drivers, outlierTrips, waiting };
}

export type LaneAnalytics = ReturnType<typeof buildLaneAnalytics> & { from: string; to: string };

/** FLT-009: trips dispatched in [from, to] (and every trip waiting at its destination now). */
export async function laneAnalytics(tenantId: string, range: { from: Date; to: Date }, now = new Date()): Promise<LaneAnalytics> {
  const trips = await prisma.transport.findMany({
    where: {
      tenantId,
      OR: [
        { createdAt: { gte: range.from, lte: range.to }, status: { in: ["COMPLETED", "LOSS"] } },
        { status: "IN_TRANSIT", arrivedAt: { not: null } },
      ],
    },
    take: 5000,
    orderBy: { createdAt: "desc" },
    select: {
      id: true, status: true, createdAt: true, loadedAt: true, departedAt: true, arrivedAt: true, completedAt: true,
      litersCarried: true, litersLost: true, destination: true,
      originLocation: { select: { name: true } }, destinationLocation: { select: { name: true } },
      order: { select: { sourceDepot: true } },
      lane: { select: { id: true, standardTransitHours: true, distanceKm: true, demurrageFreeHours: true, demurrageRatePerDay: true, origin: { select: { name: true } }, destination: { select: { name: true } } } },
      truck: { select: { id: true, name: true } },
      transporter: { select: { id: true, name: true } },
      driver: { select: { id: true, firstName: true, lastName: true } },
      deliveries: { select: { litersDespatched: true, litersReceived: true, litersReturned: true } },
    },
  });
  const built = buildLaneAnalytics(
    trips.map((t) => ({
      id: t.id,
      status: t.status,
      createdAt: t.createdAt,
      loadedAt: t.loadedAt,
      departedAt: t.departedAt,
      arrivedAt: t.arrivedAt,
      completedAt: t.completedAt,
      litersCarried: Number(t.litersCarried),
      litersLost: Number(t.litersLost),
      shortLitres: t.deliveries.reduce((s, d) => (d.litersReceived === null ? s : s + Math.max(0, Number(d.litersDespatched) - Number(d.litersReceived) - Number(d.litersReturned))), 0),
      lane: t.lane
        ? {
            id: t.lane.id,
            label: `${t.lane.origin.name} → ${t.lane.destination.name}`,
            standardTransitHours: t.lane.standardTransitHours === null ? null : Number(t.lane.standardTransitHours),
            distanceKm: t.lane.distanceKm === null ? null : Number(t.lane.distanceKm),
            freeHours: t.lane.demurrageFreeHours === null ? null : Number(t.lane.demurrageFreeHours),
            ratePerDay: t.lane.demurrageRatePerDay === null ? null : Number(t.lane.demurrageRatePerDay),
          }
        : null,
      laneFallback: `${t.originLocation?.name ?? t.order?.sourceDepot ?? "Unknown origin"} → ${t.destinationLocation?.name ?? t.destination}`,
      truck: t.truck,
      transporter: t.transporter,
      driver: t.driver ? { id: t.driver.id, name: `${t.driver.firstName} ${t.driver.lastName}`.trim() } : null,
    })),
    range,
    now,
  );
  return { ...built, from: range.from.toISOString(), to: range.to.toISOString() };
}
