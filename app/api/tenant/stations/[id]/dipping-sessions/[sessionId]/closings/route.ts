import { z } from "zod";
import { prisma } from "@/lib/db/client";
import { requireTenantActor, PERMISSIONS } from "@/lib/auth/guards";
import { audit, requestMeta } from "@/lib/auth/audit";
import { ok } from "@/lib/api/respond";
import { handleError, DomainError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { assertDayEditable } from "@/lib/station/day";
import { requiresEmptyTankConfirmation } from "@/lib/dipping/expected-opening";
import { flagMissedSegment, pendingPriceChange, segmentOf } from "@/lib/pricing/segments";

const CloseSessionSchema = z.object({
  id: z.string().optional(), // Client-generated ID
  closingLiters: z.coerce.number().nonnegative(),
  reason: z.enum(["END_OF_DAY", "PRICE_CHANGE", "ROUTINE"]),
  /** Ignored (PRC-002): the next segment's price comes from Price Control. Kept so older apps don't fail validation. */
  newPricePerLiter: z.coerce.number().positive().optional(),
  confirmedEmptyTank: z.boolean().optional(),
});

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string, sessionId: string }> }
) {
  try {
    await requireCsrf(request);
    const { id: stationId, sessionId } = await params;
    const actor = await requireTenantActor(PERMISSIONS.TENANT_DIPPINGS_WRITE.key, "STATION");
    const body = CloseSessionSchema.parse(await request.json());
    const meta = requestMeta(request);

    const session = await prisma.dippingSession.findUnique({
      where: { id: sessionId },
      include: { closings: { orderBy: { recordedAt: "desc" } }, tank: true },
    });

    // Removed dangerous fallback: closings must be attached to the exact session ID requested.

    if (!session || session.tenantId !== actor.tenantId || session.stationId !== stationId) {
      throw new DomainError(404, "not_found", "Session not found.");
    }
    // STN-001: no changes to a date whose station day is submitted or later.
    await assertDayEditable(actor.tenantId, stationId, new Date());

    if (session.status === "COMPLETED") {
      throw new DomainError(400, "session_completed", "Cannot add closings to a completed session.");
    }

    // PRC-002: a price-change reading is the interim reading at a price boundary; only when the price actually moved.
    const priceMove = await pendingPriceChange(session);
    if (body.reason === "PRICE_CHANGE" && !priceMove) {
      throw new DomainError(409, "no_price_change", "The price hasn't changed since this session's last reading. Use a routine or end-of-day reading.");
    }

    const tankCapacity = session.tank.capacity?.toNumber?.() ?? Number(session.tank.capacity);
    if (
      requiresEmptyTankConfirmation(body.closingLiters, tankCapacity) &&
      body.confirmedEmptyTank !== true
    ) {
      throw new DomainError(
        400,
        "empty_tank_unconfirmed",
        `Closing volume is ${body.closingLiters.toLocaleString()} L. Confirm on the device that the tank is nearly empty before saving.`,
      );
    }

    // Block dipping session closing if there are unapproved sales logs in the current dipping session
    if (session.closings.length > 0) {
      const closingIds = session.closings.map(c => c.id);
      const pendingSales = await prisma.salesLog.findFirst({
        where: {
          dippingClosingId: { in: closingIds },
          status: { notIn: ["APPROVED", "REJECTED"] },
        },
      });

      if (pendingSales) {
        throw new DomainError(
          400,
          "pending_sales_exists",
          "Cannot close session: There are unapproved sales in this dipping session. Please approve or reject them first."
        );
      }
    }

    // The litres since the last reading are charged at the running segment's price.
    const appliedPrice = segmentOf(session).price;
    const nextPrice = body.reason === "PRICE_CHANGE" && priceMove ? priceMove.to : null;

    const closingId = body.id || undefined; // If client sends a generated ID, use it

    const closing = await prisma.$transaction(async (tx) => {
      // Create closing
      const newClosing = await tx.dippingClosing.create({
        data: {
          id: closingId,
          tenantId: session.tenantId,
          sessionId: session.id,
          closingLiters: body.closingLiters,
          reason: body.reason,
          newPricePerLiter: nextPrice,
          appliedPrice,
        },
      });

      // Close the session if reason is END_OF_DAY
      if (body.reason === "END_OF_DAY") {
        await tx.dippingSession.update({
          where: { id: session.id },
          data: { status: "COMPLETED", completedAt: new Date() },
        });
      }

      return newClosing;
    });

    await audit({
      actorType: "TENANT_USER",
      actorId: actor.userId,
      action: "dipping_session.close",
      tenantId: actor.tenantId,
      targetType: "DippingClosing",
      targetId: closing.id,
      after: { sessionId: session.id, closingLiters: body.closingLiters, reason: body.reason } as object,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });

    // Crossed a price change without the interim reading: the reviewer sees it.
    if (priceMove && body.reason !== "PRICE_CHANGE") {
      await flagMissedSegment({ tenantId: actor.tenantId, stationId, closingId: closing.id, raisedById: actor.userId, tankName: session.tank.name, change: priceMove });
    }
    return ok({ closing, priceChange: priceMove && body.reason !== "PRICE_CHANGE" ? { ...priceMove, missed: true } : null });
  } catch (e) {
    return handleError(e);
  }
}


