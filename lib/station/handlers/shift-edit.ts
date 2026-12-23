import { assertDayEditable } from "@/lib/station/day";
import { StockMovementService } from "@/lib/inventory/stock-movement-service";
import { z } from "zod";
import { prisma } from "@/lib/db/client";
import { audit } from "@/lib/auth/audit";
import { ok } from "@/lib/api/respond";
import { DomainError } from "@/lib/api/domain-error";
import type { StationRouteCtx } from "@/lib/station/route-ctx";

/** Editing a shift log (moved out of the route, ARCH-003). */

export const EditShiftSchema = z.object({
  closingMeter: z.coerce.number().nonnegative(),
  declaredCash: z.coerce.number().nonnegative(),
  declaredPos: z.coerce.number().nonnegative(),
  declaredTransfer: z.coerce.number().nonnegative(),
});

export async function editShift({ actor, params, body, meta }: StationRouteCtx<z.output<typeof EditShiftSchema>>) {
  const { id: stationId, shiftId } = params;

  // Verify station ownership
  const station = await prisma.station.findUnique({ where: { id: stationId } });
  if (!station || station.tenantId !== actor.tenantId) {
    throw new DomainError(404, "not_found", "Station not found.");
  }

  // Fetch shift log details
  const shiftLog = await prisma.shiftLog.findUnique({
    where: { id: shiftId },
    include: {
      nozzle: {
        include: {
          pump: {
            include: {
              tank: true,
            },
          },
        },
      },
    },
  });

  if (!shiftLog || shiftLog.tenantId !== actor.tenantId || shiftLog.nozzle.pump.stationId !== stationId) {
    throw new DomainError(404, "not_found", "Shift log not found.");
  }
  // STN-001: no changes to a date whose station day is submitted or later.
  await assertDayEditable(actor.tenantId, stationId, shiftLog.shiftDate.toISOString().slice(0, 10));

  if (shiftLog.closingMeter === null) {
    throw new DomainError(400, "not_closed", "This shift log is not closed yet. You must close it first.");
  }

  if (shiftLog.reconciledAt !== null) {
    throw new DomainError(400, "already_reconciled", "This shift log has already been reconciled and cannot be edited.");
  }

  if (body.closingMeter < Number(shiftLog.openingMeter)) {
    throw new DomainError(
      400,
      "invalid_meter_readings",
      `Closing meter reading (${body.closingMeter}) cannot be less than opening reading (${Number(shiftLog.openingMeter)}).`
    );
  }

  const litersSold = body.closingMeter - Number(shiftLog.openingMeter);
  const oldLitersSold = Number(shiftLog.litersSold || 0);
  const litersDifference = litersSold - oldLitersSold;

  const tankId = shiftLog.nozzle.pump.tank.id;
  const tankCurrentLiters = Number(shiftLog.nozzle.pump.tank.currentLiters);

  if (tankCurrentLiters - litersDifference < 0) {
    throw new DomainError(
      400,
      "insufficient_tank_volume",
      `Cannot edit shift: deducting an additional ${litersDifference.toLocaleString()} L would bring tank below 0 (current: ${tankCurrentLiters.toLocaleString()} L). Record a dipping first.`
    );
  }

  const updatedShiftLog = await prisma.$transaction(async (tx) => {
    const updated = await tx.shiftLog.update({
      where: { id: shiftId },
      data: {
        closingMeter: body.closingMeter,
        litersSold,
        declaredCash: body.declaredCash,
        declaredPos: body.declaredPos,
        declaredTransfer: body.declaredTransfer,
      },
      include: {
        attendant: {
          select: {
            id: true,
            email: true,
            firstName: true,
            lastName: true,
          },
        },
      },
    });

    if (litersDifference !== 0) {
      const nextLiters = Math.max(0, tankCurrentLiters - litersDifference);
      await StockMovementService.setTankLevel(tx as never, { tankId, target: nextLiters, referenceType: "ShiftEdit", referenceId: shiftId, recordedById: actor.userId, notes: "Shift litres corrected" });
    }

    return updated;
  });

  await audit({
    actorType: "TENANT_USER",
    actorId: actor.userId,
    action: "shift.edit",
    tenantId: actor.tenantId,
    targetType: "ShiftLog",
    targetId: shiftId,
    after: {
      closingMeter: body.closingMeter,
      litersSold,
      declaredCash: body.declaredCash,
      declaredPos: body.declaredPos,
      declaredTransfer: body.declaredTransfer,
    } as object,
    ip: meta.ip,
    userAgent: meta.userAgent,
  });

  return ok({ shiftLog: updatedShiftLog });
}
