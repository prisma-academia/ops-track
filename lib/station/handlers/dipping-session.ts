import { prisma } from "@/lib/db/client";
import { ok } from "@/lib/api/respond";
import { DomainError } from "@/lib/api/domain-error";
import { pendingPriceChange, segmentOf } from "@/lib/pricing/segments";
import type { StationRouteCtx } from "@/lib/station/route-ctx";

/** One dipping session: its running price and completing it (moved out of the route, ARCH-003). */

/** PRC-002: the session's running price and whether a price-change reading is due. */
export async function getDippingSession({ actor, params }: StationRouteCtx) {
  const { id: stationId, sessionId } = params;
  const session = await prisma.dippingSession.findUnique({
    where: { id: sessionId },
    include: { closings: { orderBy: { recordedAt: "desc" } }, tank: { select: { id: true, name: true, productType: true } } },
  });
  if (!session || session.tenantId !== actor.tenantId || session.stationId !== stationId) {
    throw new DomainError(404, "not_found", "Session not found.");
  }
  const segment = segmentOf(session);
  const priceChange = session.status === "OPEN" ? await pendingPriceChange(session) : null;
  return ok({ session, segment, priceChange, readingDue: !!priceChange });
}

/** Mark a session completed (it needs at least one closing). */
export async function completeDippingSession({ actor, params }: StationRouteCtx) {
  const { id: stationId, sessionId } = params;

  const session = await prisma.dippingSession.findUnique({
    where: { id: sessionId },
    include: { closings: true },
  });

  if (!session || session.tenantId !== actor.tenantId || session.stationId !== stationId) {
    throw new DomainError(404, "not_found", "Session not found.");
  }

  if (session.closings.length === 0) {
    throw new DomainError(400, "no_closings", "Cannot complete a session with no closings.");
  }

  const updatedSession = await prisma.dippingSession.update({
    where: { id: sessionId },
    data: {
      status: "COMPLETED",
      completedAt: new Date(),
    },
  });

  return ok({ session: updatedSession });
}
