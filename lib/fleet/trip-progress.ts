import type { TripLegStatus } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { milestoneUpdate, type Milestone } from "@/lib/fleet/trip";
import { postTripInventoryQuietly } from "@/lib/ledger/trip-inventory";

/**
 * FLT-002: trip milestones and trip-leg status, moved out of the route files
 * unchanged (ARCH-003). Both are read and written within the tenant.
 */

/** Record that a trip loaded, departed or arrived. Returns the stamps written and the trip after. */
export async function recordMilestone(tenantId: string, id: string, milestone: Milestone, at: Date | null, now = new Date()) {
  const trip = await prisma.transport.findFirst({
    where: { id, tenantId },
    select: { id: true, status: true, loadedAt: true, departedAt: true, arrivedAt: true },
  });
  if (!trip) throw new DomainError(404, "not_found", "Transport not found.");
  const data = milestoneUpdate(trip, milestone, at ?? now, now);
  const updated = await prisma.transport.update({
    where: { id: trip.id },
    data,
    select: { id: true, loadedAt: true, departedAt: true, arrivedAt: true },
  });
  // DM-003 / FLT-008-x: product lifted posts from the LOADED milestone (FIN owns the posting, key trip-lifted:<tripId>).
  if (milestone === "LOADED" || milestone === "DEPARTED") await postTripInventoryQuietly(trip.id);
  return { trip, data, updated };
}

/** Set a trip leg's status; the first IN_PROGRESS and COMPLETED stamp the start and end. */
export async function setTripLegStatus(tenantId: string, legId: string, status: TripLegStatus) {
  const leg = await prisma.transportTripLeg.findUnique({ where: { id: legId, tenantId } });
  if (!leg) {
    // Kept as before: an unknown leg is a plain error (500), not a 404.
    throw new Error("Trip Leg not found");
  }
  const updatedLeg = await prisma.transportTripLeg.update({
    where: { id: legId },
    data: {
      status,
      ...(status === "IN_PROGRESS" && !leg.startedAt ? { startedAt: new Date() } : {}),
      ...(status === "COMPLETED" && !leg.completedAt ? { completedAt: new Date() } : {}),
    },
  });
  return { leg, updatedLeg };
}
