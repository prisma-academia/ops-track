import { z } from "zod";
import { prisma } from "@/lib/db/client";
import { audit } from "@/lib/auth/audit";
import { ok } from "@/lib/api/respond";
import { DomainError } from "@/lib/api/domain-error";
import { assertDayEditable } from "@/lib/station/day";
import { fetchExpectedOpeningBeforeSession } from "@/lib/dipping/session-context";
import { soldLitersForClosingInterval } from "@/lib/dipping/expected-opening";
import { receiptLitres } from "@/lib/dipping/receipts";
import { reconcileTankCurrentLiters } from "@/lib/inventory/tank-balance";
import { correctReadingLiters, correctReadingMeasured } from "@/lib/station/tank-readings";
import { litresFromEntry } from "@/lib/station/strapping-service";
import { StockMovementService } from "@/lib/inventory/stock-movement-service";
import type { StationRouteCtx } from "@/lib/station/route-ctx";

/** Correcting a session's opening dip (moved out of the route, ARCH-003). */

export const CorrectSchema = z
  .object({
    closingLiters: z.coerce.number().nonnegative().optional(),
    reason: z.string().min(3).max(2000),
    /**
     * STN-002: the corrected closing dip in cm (with optional water dip and
     * temperature), worked out through the tank's strapping chart like the
     * closing correction. When given it replaces closingLiters and the reading
     * keeps the cm it came from.
     */
    closingDipCm: z.coerce.number().nonnegative().max(2000).optional(),
    closingWaterCm: z.coerce.number().nonnegative().max(2000).optional(),
    closingTemperatureC: z.coerce.number().min(-10).max(60).optional(),
  })
  .refine((b) => b.closingLiters !== undefined || b.closingDipCm !== undefined, {
    message: "Give the closing in litres or in cm.",
    path: ["closingLiters"],
  });

export async function correctDippingSession({ actor, params, body, meta }: StationRouteCtx<z.output<typeof CorrectSchema>>) {
  const { id: stationId, sessionId } = params;

  const session = await prisma.dippingSession.findUnique({
    where: { id: sessionId },
    include: {
      tank: true,
      closings: { orderBy: { recordedAt: "desc" }, take: 1 },
    },
  });

  if (!session || session.tenantId !== actor.tenantId || session.stationId !== stationId) {
    throw new DomainError(404, "not_found", "Session not found.");
  }

  const closing = session.closings[0];
  if (!closing) {
    throw new DomainError(400, "no_closing", "This session has no closing dip to correct.");
  }

  const salesLog = await prisma.salesLog.findFirst({
    where: { dippingClosingId: closing.id, tenantId: actor.tenantId },
    include: { payments: true },
  });

  if (!salesLog) {
    throw new DomainError(404, "not_found", "No sales report is linked to this dipping.");
  }
  // STN-001: no changes to a date whose station day is submitted or later.
  await assertDayEditable(actor.tenantId, stationId, salesLog.logDate.toISOString().slice(0, 10));

  const expectedOpening = await fetchExpectedOpeningBeforeSession(prisma, session);
  if (expectedOpening == null) {
    throw new DomainError(
      400,
      "no_prior_close",
      "Cannot correct: there is no previous closing to restore as the opening.",
    );
  }

  // STN-002: a closing given in cm is worked out through the tank's strapping chart.
  const closingEntry =
    body.closingDipCm === undefined
      ? null
      : await litresFromEntry({ tenantId: actor.tenantId, tankId: session.tankId, product: session.tank.productType, dipCm: body.closingDipCm, waterCm: body.closingWaterCm, temperatureC: body.closingTemperatureC });

  const oldOpening = session.openingLiters.toNumber();
  const oldClosing = closing.closingLiters.toNumber();
  const newOpening = expectedOpening;
  const newClosing = closingEntry ? closingEntry.liters : body.closingLiters!;
  // INV-002: product received since the session opened counts towards what was available to sell.
  const received = await receiptLitres(prisma, { tenantId: actor.tenantId, tankId: session.tankId, after: session.openedAt, upTo: closing.recordedAt });
  const newLitersSold = soldLitersForClosingInterval(newOpening + received, newClosing);

  const result = await prisma.$transaction(async (tx) => {
    await tx.dippingSession.update({
      where: { id: session.id },
      data: {
        openingLiters: newOpening,
        openingGapConfirmed: false,
      },
    });

    await tx.dippingClosing.update({
      where: { id: closing.id },
      data: { closingLiters: newClosing },
    });
    // STN-002: keep the day's tank sheet in step.
    await correctReadingLiters(tx, "DippingSession", session.id, newOpening);
    if (closingEntry?.measured) await correctReadingMeasured(tx, "DippingClosing", closing.id, newClosing, closingEntry.measured);
    else await correctReadingLiters(tx, "DippingClosing", closing.id, newClosing);

    const price = salesLog.pricePerLiter.toNumber();
    const expectedAmount = newLitersSold * price;
    const approvedPaid = salesLog.payments
      .filter((p) => p.status === "APPROVED")
      .reduce((sum, p) => sum + p.amount.toNumber(), 0);
    const appliedCredit = salesLog.appliedCredit.toNumber();
    const reconciled = approvedPaid + appliedCredit;
    const needsReview = Math.abs(reconciled - expectedAmount) > 1;

    const updatedSale = await tx.salesLog.update({
      where: { id: salesLog.id },
      data: {
        litersSold: newLitersSold,
        status: needsReview ? "PARTIAL" : salesLog.status,
        reason: needsReview ? "Dip corrected. Review the payments." : salesLog.reason,
      },
    });

    const tankDelta = newClosing - oldClosing;
    if (Math.abs(tankDelta) > 0.001) {
      await StockMovementService.recordAdjustment(
        tx as never,
        {
          tenantId: actor.tenantId,
          stationId,
          tankId: session.tankId,
          productType: session.tank.productType,
          quantity: tankDelta,
          referenceId: closing.id,
          notes: `Dip correction: ${body.reason}`,
          recordedById: actor.userId,
        },
        { applyToTank: false },
      );
    }

    await reconcileTankCurrentLiters(tx as never, session.tankId);

    const correction = await tx.dipCorrection.create({
      data: {
        tenantId: actor.tenantId,
        sessionId: session.id,
        salesLogId: salesLog.id,
        oldOpeningLiters: oldOpening,
        newOpeningLiters: newOpening,
        oldClosingLiters: oldClosing,
        newClosingLiters: newClosing,
        reason: body.reason,
        correctedById: actor.userId,
      },
    });

    return { updatedSale, correction };
  });

  await audit({
    actorType: "TENANT_USER",
    actorId: actor.userId,
    action: "dipping_session.correct",
    tenantId: actor.tenantId,
    targetType: "DippingSession",
    targetId: session.id,
    after: {
      oldOpening,
      newOpening,
      oldClosing,
      newClosing,
      salesLogId: salesLog.id,
      ...(closingEntry?.measured ? { closingDipCm: closingEntry.measured.dipCm, chartVersion: closingEntry.measured.chartVersion } : {}),
    } as object,
    ip: meta.ip,
    userAgent: meta.userAgent,
  });

  return ok({
    salesLog: result.updatedSale,
    correction: result.correction,
    litersSold: newLitersSold,
  });
}
