import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { dispatchBlockers, type Blocker } from "@/lib/fleet/compliance";
import { laneTransitBenchmarks, tripClock } from "@/lib/fleet/trip-clock";

/**
 * FLT-003: server-side dispatch rules (US-8.2). The form can suggest; the
 * server decides:
 *   - a truck carries no more than its capacity (409 over_capacity)
 *   - a truck or driver is on one trip at a time (409 truck_busy / driver_busy)
 *   - expired blocking documents stop dispatch (FLT-007, assertDispatchable)
 */
type Db = Pick<typeof prisma, "truck" | "driver" | "transport">;
export type Assignment = { truckId?: string | null; driverId?: string | null; litersCarried: number; isOneTime?: boolean };

export async function assertAssignable(db: Db, tenantId: string, assignments: Assignment[], opts: { excludeTransportId?: string } = {}) {
  const own = assignments.filter((a) => !a.isOneTime);
  const truckIds = own.map((a) => a.truckId).filter((x): x is string => !!x);
  const driverIds = own.map((a) => a.driverId).filter((x): x is string => !!x);

  const dupTruck = truckIds.find((id, i) => truckIds.indexOf(id) !== i);
  if (dupTruck) throw new DomainError(409, "truck_busy", "The same truck is assigned twice.");
  const dupDriver = driverIds.find((id, i) => driverIds.indexOf(id) !== i);
  if (dupDriver) throw new DomainError(409, "driver_busy", "The same driver is assigned twice.");

  if (truckIds.length) {
    const trucks = await db.truck.findMany({ where: { tenantId, id: { in: truckIds } }, select: { id: true, name: true, capacityLiters: true } });
    const byId = new Map(trucks.map((t) => [t.id, t]));
    for (const a of own) {
      const t = a.truckId ? byId.get(a.truckId) : undefined;
      if (a.truckId && !t) throw new DomainError(404, "not_found", "Truck not found.");
      if (t && Number(t.capacityLiters) > 0 && a.litersCarried > Number(t.capacityLiters)) {
        throw new DomainError(409, "over_capacity", `${t.name} holds ${Number(t.capacityLiters).toLocaleString("en-NG")} L; this trip would carry ${a.litersCarried.toLocaleString("en-NG")} L.`);
      }
    }
  }

  const exclude = opts.excludeTransportId ? { id: { not: opts.excludeTransportId } } : {};
  if (truckIds.length) {
    const busy = await db.transport.findFirst({ where: { tenantId, status: "IN_TRANSIT", truckId: { in: truckIds }, ...exclude }, select: { destination: true, truck: { select: { name: true } } } });
    if (busy) throw new DomainError(409, "truck_busy", `${busy.truck?.name ?? "That truck"} is already on a trip to ${busy.destination}. Complete that trip first.`);
  }
  if (driverIds.length) {
    const busy = await db.transport.findFirst({ where: { tenantId, status: "IN_TRANSIT", driverId: { in: driverIds }, ...exclude }, select: { destination: true, driver: { select: { firstName: true, lastName: true } } } });
    if (busy) {
      const name = busy.driver ? `${busy.driver.firstName} ${busy.driver.lastName}`.trim() : "That driver";
      throw new DomainError(409, "driver_busy", `${name} is already on a trip to ${busy.destination}. Complete that trip first.`);
    }
  }
}

export type TruckOption = { id: string; name: string; transporter: string | null; capacity: number; busy: boolean; blockers: Blocker[] };
export type Suggestion = { truckId: string; score: number; reasons: string[] };

/**
 * Ranks trucks for an order's remaining litres: free trucks with valid
 * documents first, then the one whose capacity fits the remaining litres best
 * (fills the most of it without leaving the truck mostly empty).
 */
export function suggestTrucks(remaining: number, trucks: TruckOption[], limit = 3): Suggestion[] {
  return trucks
    .filter((t) => !t.busy && !t.blockers.length && t.capacity > 0)
    .map((t) => {
      const load = Math.min(t.capacity, remaining);
      const fill = load / t.capacity; // how full the truck goes
      const cover = load / Math.max(remaining, 1); // how much of the order it lifts
      const reasons = [
        t.capacity >= remaining ? `Lifts all ${remaining.toLocaleString("en-NG")} L` : `Lifts ${load.toLocaleString("en-NG")} of ${remaining.toLocaleString("en-NG")} L`,
        `${Math.round(fill * 100)}% full`,
        "Documents valid",
      ];
      return { truckId: t.id, score: Math.round((cover * 0.6 + fill * 0.4) * 100), reasons };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}

/** Everything the dispatch board shows, in one read. */
export async function dispatchBoard(tenantId: string, today?: Date, now = new Date()) {
  const [orders, trucks, trips] = await Promise.all([
    prisma.order.findMany({
      where: { tenantId, status: { in: ["CONFIRMED", "ASSIGNED"] } },
      select: { id: true, reference: true, productType: true, litersOrdered: true, sourceDepot: true, createdAt: true, transports: { where: { status: { not: "CANCELLED" } }, select: { litersCarried: true } } },
      orderBy: { createdAt: "asc" },
      take: 100,
    }),
    prisma.truck.findMany({
      where: { tenantId, status: "ACTIVE", isActive: true },
      select: { id: true, name: true, capacityLiters: true, transporter: { select: { name: true } } },
      orderBy: { name: "asc" },
    }),
    prisma.transport.findMany({
      where: { tenantId, status: "IN_TRANSIT" },
      select: { id: true, destination: true, litersCarried: true, truckId: true, oneTimeTruckPlate: true, createdAt: true, loadedAt: true, departedAt: true, arrivedAt: true, truck: { select: { name: true } }, order: { select: { reference: true } }, lane: { select: { id: true, standardTransitHours: true, demurrageFreeHours: true, demurrageRatePerDay: true } } },
      orderBy: { createdAt: "asc" },
    }),
  ]);
  const busy = new Set(trips.map((t) => t.truckId).filter(Boolean));
  // FLT-009 follow-up: ETA from the lane's normal transit time, and the demurrage clock once arrived.
  const benchmarks = await laneTransitBenchmarks(tenantId, trips.flatMap((t) => (t.lane ? [{ id: t.lane.id, standardTransitHours: t.lane.standardTransitHours === null ? null : Number(t.lane.standardTransitHours) }] : [])), now);
  const blockers = await dispatchBlockers(prisma, tenantId, { truckIds: trucks.map((t) => t.id), driverIds: [] }, today);
  const truckOptions: TruckOption[] = trucks.map((t) => ({
    id: t.id,
    name: t.name,
    transporter: t.transporter?.name ?? null,
    capacity: Number(t.capacityLiters),
    busy: busy.has(t.id),
    blockers: blockers.filter((b) => b.subject === "truck" && b.id === t.id),
  }));
  const toLift = orders
    .map((o) => {
      const remaining = Number(o.litersOrdered) - o.transports.reduce((s, t) => s + Number(t.litersCarried), 0);
      return { id: o.id, reference: o.reference, productType: o.productType, depot: o.sourceDepot, ordered: Number(o.litersOrdered), remaining, createdAt: o.createdAt.toISOString() };
    })
    .filter((o) => o.remaining > 0)
    .map((o) => ({ ...o, suggestions: suggestTrucks(o.remaining, truckOptions) }));
  return {
    orders: toLift,
    trucks: truckOptions,
    trips: trips.map((t) => ({
      id: t.id,
      destination: t.destination,
      litres: Number(t.litersCarried),
      truck: t.truck?.name ?? t.oneTimeTruckPlate ?? "—",
      order: t.order?.reference ?? null,
      since: (t.departedAt ?? t.createdAt).toISOString(),
      stage: t.arrivedAt ? "Arrived" : t.departedAt ? "On the road" : t.loadedAt ? "Loaded" : "Dispatched",
      clock: tripClock(
        { createdAt: t.createdAt, loadedAt: t.loadedAt, departedAt: t.departedAt, arrivedAt: t.arrivedAt, freeHours: t.lane?.demurrageFreeHours == null ? null : Number(t.lane.demurrageFreeHours), ratePerDay: t.lane?.demurrageRatePerDay == null ? null : Number(t.lane.demurrageRatePerDay) },
        t.lane ? benchmarks.get(t.lane.id) ?? null : null,
        now,
      ),
    })),
  };
}
