import type { LocationKind, ProductType } from "@/lib/generated/prisma/client";
import { DomainError } from "@/lib/api/domain-error";
import type { TenantScope } from "./scope";

/**
 * ARCH-003: the fleet network aggregate (DM-007): places, the lanes between
 * them and the rate cards on each lane. Every query carries the scope's
 * tenant; callers never pass a tenant id.
 */
export function fleetNetworkRepo(scope: TenantScope) {
  const { db, tenantId } = scope;
  const activeRates = () => ({ OR: [{ effectiveTo: null }, { effectiveTo: { gte: new Date() } }] });

  return {
    listLocations(filter: { kind?: LocationKind; q?: string }) {
      return db.location.findMany({
        where: { tenantId, ...(filter.kind ? { kind: filter.kind } : {}), ...(filter.q ? { OR: [{ name: { contains: filter.q, mode: "insensitive" as const } }, { aliases: { has: filter.q } }] } : {}) },
        orderBy: { name: "asc" },
        take: 500,
        select: { id: true, kind: true, name: true, aliases: true, depotId: true, stationId: true, state: true, active: true, _count: { select: { tripsFrom: true, tripsTo: true } } },
      });
    },

    locationByKey(matchKey: string) {
      return db.location.findUnique({ where: { tenantId_matchKey: { tenantId, matchKey } }, select: { id: true, name: true } });
    },

    /** Throws 404 unless every id is one of this tenant's places. */
    async requireLocations(ids: string[]) {
      const unique = [...new Set(ids)];
      const found = await db.location.count({ where: { tenantId, id: { in: unique } } });
      if (found !== unique.length) throw new DomainError(404, "not_found", "Location not found.");
    },

    async requireDepot(id: string) {
      if (!(await db.depot.findFirst({ where: { id, tenantId }, select: { id: true } }))) throw new DomainError(404, "not_found", "Depot not found.");
    },

    async requireStation(id: string) {
      if (!(await db.station.findFirst({ where: { id, tenantId }, select: { id: true } }))) throw new DomainError(404, "not_found", "Station not found.");
    },

    async requireTransporter(id: string) {
      if (!(await db.transporter.findFirst({ where: { id, tenantId }, select: { id: true } }))) throw new DomainError(404, "not_found", "Transporter not found.");
    },

    createLocation(data: { name: string; matchKey: string; kind: LocationKind; depotId?: string | null; stationId?: string | null; state?: string | null }) {
      return db.location.create({ data: { tenantId, name: data.name, matchKey: data.matchKey, kind: data.kind, aliases: [data.name], depotId: data.depotId ?? null, stationId: data.stationId ?? null, state: data.state ?? null } });
    },

    listLanes() {
      return db.lane.findMany({
        where: { tenantId },
        orderBy: { createdAt: "asc" },
        include: { origin: { select: { id: true, name: true } }, destination: { select: { id: true, name: true } }, rateCards: { where: activeRates(), orderBy: { effectiveFrom: "desc" } }, _count: { select: { trips: true } } },
      });
    },

    async requireLane(id: string) {
      const lane = await db.lane.findFirst({ where: { id, tenantId }, select: { id: true } });
      if (!lane) throw new DomainError(404, "not_found", "Lane not found.");
      return lane;
    },

    laneBetween(originId: string, destinationId: string) {
      return db.lane.findUnique({ where: { tenantId_originId_destinationId: { tenantId, originId, destinationId } }, select: { id: true } });
    },

    createLane(data: { originId: string; destinationId: string; distanceKm?: number | null; standardTransitHours?: number | null }) {
      return db.lane.create({ data: { tenantId, originId: data.originId, destinationId: data.destinationId, distanceKm: data.distanceKm ?? null, standardTransitHours: data.standardTransitHours ?? null } });
    },

    /** Trips already run between the lane's two places join it. */
    async linkTripsToLane(lane: { id: string; originId: string; destinationId: string }) {
      const linked = await db.transport.updateMany({ where: { tenantId, originLocationId: lane.originId, destinationLocationId: lane.destinationId, laneId: null }, data: { laneId: lane.id } });
      return linked.count;
    },

    /** The open card for this lane, transporter and product (no end date), newest first. */
    openRateCard(laneId: string, key: { transporterId: string | null; productType: ProductType | null }) {
      return db.rateCard.findFirst({ where: { tenantId, laneId, transporterId: key.transporterId, productType: key.productType, effectiveTo: null }, orderBy: { effectiveFrom: "desc" } });
    },

    closeRateCard(id: string, effectiveTo: Date) {
      return db.rateCard.update({ where: { id, tenantId }, data: { effectiveTo } });
    },

    createRateCard(data: { laneId: string; transporterId: string | null; productType: ProductType | null; ratePerLiter: number; effectiveFrom: Date; createdById: string }) {
      return db.rateCard.create({ data: { tenantId, ...data } });
    },

    /** FLT-009: the lane's normal transit time and demurrage terms (null clears a value). */
    async updateLaneTerms(id: string, data: { standardTransitHours?: number | null; demurrageFreeHours?: number | null; demurrageRatePerDay?: number | null }) {
      const before = await db.lane.findFirst({ where: { id, tenantId }, select: { id: true, standardTransitHours: true, demurrageFreeHours: true, demurrageRatePerDay: true } });
      if (!before) throw new DomainError(404, "not_found", "Lane not found.");
      const after = await db.lane.update({ where: { id, tenantId }, data, select: { id: true, standardTransitHours: true, demurrageFreeHours: true, demurrageRatePerDay: true } });
      return { before, after };
    },
  };
}

export type FleetNetworkRepo = ReturnType<typeof fleetNetworkRepo>;
