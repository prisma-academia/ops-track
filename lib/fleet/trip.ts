import type { TransportStatus } from "@/lib/generated/prisma/client";
import { DomainError } from "@/lib/api/domain-error";
import { defineMachine } from "@/lib/state/machine";
import type { FleetSettings } from "@/lib/fleet/fleet-settings";

/**
 * FLT-002 (L8): the trip's status changes only along these lines, and each
 * change is stamped and logged. Loaded / departed / arrived are milestones
 * recorded while the trip is in transit (they don't change its status).
 */
export const tripMachine = defineMachine<TransportStatus, "complete" | "lose" | "cancel" | "reopen">("trip", {
  complete: { from: ["IN_TRANSIT"], to: "COMPLETED", label: "Complete the trip" },
  lose: { from: ["IN_TRANSIT"], to: "LOSS", label: "Close the trip as a loss" },
  cancel: { from: ["IN_TRANSIT"], to: "CANCELLED", label: "Cancel the trip" },
  reopen: { from: ["COMPLETED", "LOSS"], to: "IN_TRANSIT", label: "Reopen the trip" },
});

const ACTION_TO: Record<TransportStatus, "complete" | "lose" | "cancel" | "reopen"> = {
  COMPLETED: "complete",
  LOSS: "lose",
  CANCELLED: "cancel",
  IN_TRANSIT: "reopen",
};

/** Validates a requested status change; returns the action name, or null for no change. */
export function tripAction(from: TransportStatus, to: TransportStatus | undefined) {
  if (!to || to === from) return null;
  const action = ACTION_TO[to];
  tripMachine.next(from, action);
  return action;
}

/** Timestamps that go with entering a status (reopening clears the closing stamps). */
export function statusStamps(to: TransportStatus, now: Date) {
  switch (to) {
    case "COMPLETED":
    case "LOSS":
      return { completedAt: now, cancelledAt: null };
    case "CANCELLED":
      return { cancelledAt: now };
    case "IN_TRANSIT":
      return { completedAt: null, arrivedAt: null };
  }
}

export const MILESTONES = ["LOADED", "DEPARTED", "ARRIVED"] as const;
export type Milestone = (typeof MILESTONES)[number];
const FIELD = { LOADED: "loadedAt", DEPARTED: "departedAt", ARRIVED: "arrivedAt" } as const;
const LABEL = { LOADED: "loaded", DEPARTED: "departed", ARRIVED: "arrived" } as const;

type Stamps = { status: TransportStatus; loadedAt: Date | null; departedAt: Date | null; arrivedAt: Date | null };

/**
 * Checks a milestone and returns the field to set. Milestones happen in order
 * (loaded ≤ departed ≤ arrived), only on a trip in transit, never in the future
 * (5 minutes of clock skew allowed).
 */
export function milestoneUpdate(trip: Stamps, milestone: Milestone, at: Date, now: Date) {
  if (trip.status !== "IN_TRANSIT") throw new DomainError(409, "invalid_transition", "Milestones can only be recorded on a trip in transit.");
  if (at.getTime() > now.getTime() + 5 * 60_000) throw new DomainError(400, "validation_error", "That time is in the future.");
  const before = { LOADED: [], DEPARTED: ["LOADED"], ARRIVED: ["LOADED", "DEPARTED"] }[milestone] as Milestone[];
  const after = { LOADED: ["DEPARTED", "ARRIVED"], DEPARTED: ["ARRIVED"], ARRIVED: [] }[milestone] as Milestone[];
  for (const m of before) {
    const t = trip[FIELD[m]];
    if (t && at < t) throw new DomainError(409, "milestone_order", `The trip can't have ${LABEL[milestone]} before it ${LABEL[m]} (${t.toISOString()}).`);
  }
  for (const m of after) {
    const t = trip[FIELD[m]];
    if (t && at > t) throw new DomainError(409, "milestone_order", `The trip can't have ${LABEL[milestone]} after it ${LABEL[m]} (${t.toISOString()}).`);
  }
  return { [FIELD[milestone]]: at } as Partial<Record<(typeof FIELD)[Milestone], Date>>;
}

/** The fleet settings a trip was dispatched under, falling back to today's. */
export function tripFleetSettings(snapshot: unknown, live: FleetSettings): FleetSettings {
  return snapshot && typeof snapshot === "object" ? { ...live, ...(snapshot as Partial<FleetSettings>) } : live;
}
