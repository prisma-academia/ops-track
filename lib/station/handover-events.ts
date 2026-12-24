import { prisma } from "@/lib/db/client";
import { notifyInApp } from "@/lib/notifications/in-app";

/**
 * STN-009: outbox events from shift handovers. The incoming supervisor hears
 * that a handover waits for them; the outgoing one hears how it was settled.
 */
export const HANDOVER_REQUESTED_EVENT = "ShiftHandoverRequested";
export const HANDOVER_DECIDED_EVENT = "ShiftHandoverDecided";

const naira = (v: number) => `₦${v.toLocaleString("en-NG", { maximumFractionDigits: 2 })}`;

/** In-app notice for a handover event. Platform context (outbox worker). */
export async function notifyHandover(event: { type: string; tenantId: string | null; aggregateId: string | null }) {
  if (!event.tenantId || !event.aggregateId) return;
  const h = await prisma.shiftHandover.findFirst({
    where: { id: event.aggregateId, tenantId: event.tenantId },
    select: {
      status: true,
      fromUserId: true,
      toUserId: true,
      cashCounted: true,
      flagged: true,
      ticketId: true,
      station: { select: { name: true } },
    },
  });
  if (!h) return;
  const users = await prisma.tenantUser.findMany({ where: { tenantId: event.tenantId, id: { in: [h.fromUserId, h.toUserId] } }, select: { id: true, firstName: true, lastName: true, email: true } });
  const byId = new Map(users.map((u) => [u.id, u]));
  const name = (id: string) => {
    const u = byId.get(id);
    return u ? [u.firstName, u.lastName].filter(Boolean).join(" ") || u.email : "Someone";
  };

  if (event.type === HANDOVER_REQUESTED_EVENT) {
    // Settled before the worker got to it: nothing to ask for any more.
    if (h.status !== "PENDING") return;
    await notifyInApp({
      tenantId: event.tenantId,
      module: "STATION",
      title: `${h.station.name}: a shift handover is waiting for you`,
      body: `${name(h.fromUserId)} handed over ${h.station.name} with ${naira(Number(h.cashCounted))} counted in the tills${h.flagged ? ", which differs from what the records expect" : ""}. Open the station page to accept it, with your own count if you like, or dispute it.`,
      userIds: [h.toUserId],
    });
    return;
  }
  if (event.type === HANDOVER_DECIDED_EVENT && (h.status === "ACCEPTED" || h.status === "DISPUTED")) {
    await notifyInApp({
      tenantId: event.tenantId,
      module: "STATION",
      title: h.status === "ACCEPTED" ? `${h.station.name}: your handover was accepted` : `${h.station.name}: your handover was disputed`,
      body:
        h.status === "ACCEPTED"
          ? `${name(h.toUserId)} accepted the shift handover.${h.ticketId ? " The cash difference was raised as an exception for follow-up." : ""}`
          : `${name(h.toUserId)} disputed the shift handover. It was raised as an exception for follow-up.`,
      userIds: [h.fromUserId],
    });
  }
}
