import { z } from "zod";
import { prisma } from "@/lib/db/client";
import { assertTenantOwner } from "@/lib/auth/guards";
import { audit } from "@/lib/auth/audit";
import { ok } from "@/lib/api/respond";
import { DomainError } from "@/lib/api/domain-error";
import { assertDayEditable } from "@/lib/station/day";
import { soldLitersForClosingInterval } from "@/lib/dipping/expected-opening";
import { closingWindow, receiptLitres } from "@/lib/dipping/receipts";
import { assertDippingCorrectionVolumes } from "@/lib/dipping/validate-correction";
import { reconcileTankCurrentLiters } from "@/lib/inventory/tank-balance";
import { correctReadingLiters, correctReadingMeasured } from "@/lib/station/tank-readings";
import { litresFromEntry } from "@/lib/station/strapping-service";
import { StockMovementService } from "@/lib/inventory/stock-movement-service";
import type { StationRouteCtx } from "@/lib/station/route-ctx";

/** Correcting a closing dip (moved out of the route, ARCH-003). */

export const CorrectDippingSchema = z.object({
  openingLiters: z.coerce.number().nonnegative(),
  closingLiters: z.coerce.number().nonnegative(),
  pricePerLiter: z.coerce.number().positive(),
  reason: z.string().min(3).max(2000),
  /**
   * STN-002: the corrected closing dip in cm (with optional water dip and
   * temperature). When given, the litres come from the tank's strapping chart
   * and replace closingLiters, and the reading keeps the cm it was worked out from.
   */
  closingDipCm: z.coerce.number().nonnegative().max(2000).optional(),
  closingWaterCm: z.coerce.number().nonnegative().max(2000).optional(),
  closingTemperatureC: z.coerce.number().min(-10).max(60).optional(),
});

export async function correctSessionClosing({ actor, params, body, meta }: StationRouteCtx<z.output<typeof CorrectDippingSchema>>) {
  const { id: stationId, sessionId, closingId } = params;
  assertTenantOwner(
    actor,
    "Only the workspace owner can correct a published dipping.",
  );

  const session = await prisma.dippingSession.findUnique({
    where: { id: sessionId },
    include: {
      tank: true,
      closings: { orderBy: { recordedAt: "asc" } },
    },
  });

  if (!session || session.tenantId !== actor.tenantId || session.stationId !== stationId) {
    throw new DomainError(404, "not_found", "Session not found.");
  }

  const closingIndex = session.closings.findIndex((c) => c.id === closingId);
  if (closingIndex < 0) {
    throw new DomainError(404, "not_found", "Closing not found.");
  }

  const closing = session.closings[closingIndex];
  // STN-002: a closing corrected in cm is worked out through the tank's strapping chart.
  const closingEntry =
    body.closingDipCm === undefined
      ? null
      : await litresFromEntry({ tenantId: actor.tenantId, tankId: session.tankId, product: session.tank.productType, dipCm: body.closingDipCm, waterCm: body.closingWaterCm, temperatureC: body.closingTemperatureC });
  if (closingEntry) body = { ...body, closingLiters: closingEntry.liters };
  // STN-001: no changes to a date whose station day is submitted or later.
  await assertDayEditable(actor.tenantId, stationId, closing.recordedAt);
  const oldOpeningInterval =
    closingIndex === 0
      ? session.openingLiters.toNumber()
      : session.closings[closingIndex - 1].closingLiters.toNumber();
  const oldClosing = closing.closingLiters.toNumber();
  const oldPrice = closing.appliedPrice.toNumber();

  const salesLog = await prisma.salesLog.findFirst({
    where: { dippingClosingId: closing.id, tenantId: actor.tenantId },
    include: { payments: true },
  });

  if (salesLog?.status === "APPROVED") {
    throw new DomainError(
      400,
      "already_approved",
      "Cannot correct a dipping with an approved sales report.",
    );
  }

  // INV-002: product received during this period counts towards what was available to sell.
  const win = closingWindow(session, closing.id);
  const received = await receiptLitres(prisma, { tenantId: actor.tenantId, tankId: session.tankId, after: win.from, upTo: win.to });

  await assertDippingCorrectionVolumes(
    prisma,
    session,
    closing.id,
    body.openingLiters,
    body.closingLiters,
    received,
  );

  const newLitersSold = soldLitersForClosingInterval(
    body.openingLiters + received,
    body.closingLiters,
  );

  const result = await prisma.$transaction(async (tx) => {
    if (closingIndex === 0) {
      await tx.dippingSession.update({
        where: { id: session.id },
        data: {
          openingLiters: body.openingLiters,
          openingGapConfirmed: false,
        },
      });
    } else {
      const priorClosing = session.closings[closingIndex - 1];
      await tx.dippingClosing.update({
        where: { id: priorClosing.id },
        data: { closingLiters: body.openingLiters },
      });
    }

    await tx.dippingClosing.update({
      where: { id: closing.id },
      data: {
        closingLiters: body.closingLiters,
        appliedPrice: body.pricePerLiter,
      },
    });
    // STN-002: keep the day's tank sheet in step.
    if (closingIndex === 0) await correctReadingLiters(tx, "DippingSession", session.id, body.openingLiters);
    else await correctReadingLiters(tx, "DippingClosing", session.closings[closingIndex - 1].id, body.openingLiters);
    if (closingEntry?.measured) await correctReadingMeasured(tx, "DippingClosing", closing.id, body.closingLiters, closingEntry.measured);
    else await correctReadingLiters(tx, "DippingClosing", closing.id, body.closingLiters);

    const sessionMatchesOldPrice =
      Math.abs(session.pricePerLiter.toNumber() - oldPrice) < 0.000_1;
    if (sessionMatchesOldPrice) {
      await tx.dippingSession.update({
        where: { id: session.id },
        data: { pricePerLiter: body.pricePerLiter },
      });
    }

    let updatedSale = null;
    if (salesLog) {
      const expectedAmount = newLitersSold * body.pricePerLiter;
      const approvedPaid = salesLog.payments
        .filter((p) => p.status === "APPROVED")
        .reduce((sum, p) => sum + p.amount.toNumber(), 0);
      const appliedCredit = salesLog.appliedCredit.toNumber();
      const reconciled = approvedPaid + appliedCredit;
      const needsReview = Math.abs(reconciled - expectedAmount) > 1;

      updatedSale = await tx.salesLog.update({
        where: { id: salesLog.id },
        data: {
          litersSold: newLitersSold,
          pricePerLiter: body.pricePerLiter,
          status: needsReview ? "PARTIAL" : salesLog.status,
          reason: needsReview
            ? "Dipping corrected. Review the payments."
            : salesLog.reason,
        },
      });
    }

    const tankDelta = body.closingLiters - oldClosing;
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
          notes: `Dipping correction: ${body.reason}`,
          recordedById: actor.userId,
        },
        { applyToTank: false },
      );
    }

    await reconcileTankCurrentLiters(tx as never, session.tankId);

    if (salesLog) {
      await tx.dipCorrection.create({
        data: {
          tenantId: actor.tenantId,
          sessionId: session.id,
          salesLogId: salesLog.id,
          oldOpeningLiters: oldOpeningInterval,
          newOpeningLiters: body.openingLiters,
          oldClosingLiters: oldClosing,
          newClosingLiters: body.closingLiters,
          reason: body.reason,
          correctedById: actor.userId,
        },
      });
    }

    return { updatedSale, litersSold: newLitersSold };
  });

  await audit({
    actorType: "TENANT_USER",
    actorId: actor.userId,
    action: "dipping_closing.correct",
    tenantId: actor.tenantId,
    targetType: "DippingClosing",
    targetId: closing.id,
    after: {
      sessionId: session.id,
      closingId: closing.id,
      salesLogId: salesLog?.id ?? null,
      oldOpening: oldOpeningInterval,
      newOpening: body.openingLiters,
      oldClosing,
      newClosing: body.closingLiters,
      oldPrice,
      newPrice: body.pricePerLiter,
      litersSold: result.litersSold,
      reason: body.reason,
      ...(closingEntry?.measured ? { closingDipCm: closingEntry.measured.dipCm, chartVersion: closingEntry.measured.chartVersion } : {}),
    } as object,
    ip: meta.ip,
    userAgent: meta.userAgent,
  });

  return ok({
    litersSold: result.litersSold,
    expectedRevenue: result.litersSold * body.pricePerLiter,
    salesLog: result.updatedSale,
  });
}
