import { z } from "zod";
import { zUploadedFile } from "@/lib/storage/file-ref";
import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { hasPermission, PERMISSIONS, type TenantActor } from "@/lib/auth/permissions";
import { assertDayEditable } from "./day";

export const CloseShiftInput = z.object({
  closingMeter: z.coerce.number().nonnegative(),
  declaredCash: z.coerce.number().nonnegative(),
  declaredPos: z.coerce.number().nonnegative(),
  declaredTransfer: z.coerce.number().nonnegative(),
  closingPhotoUrl: zUploadedFile().optional().nullable(),
});

/**
 * Close a nozzle shift with its closing meter reading and the attendant's
 * declarations. Shared by the shift close route and offline sync (ARCH-009).
 */
export async function closeShift(actor: TenantActor, stationId: string, shiftId: string, input: z.infer<typeof CloseShiftInput>) {
  if (!hasPermission(actor, PERMISSIONS.TENANT_SHIFTS_WRITE.key)) throw new DomainError(403, "forbidden", "You don't have permission to do that.");
  const station = await prisma.station.findUnique({ where: { id: stationId } });
  if (!station || station.tenantId !== actor.tenantId) throw new DomainError(404, "not_found", "Station not found.");

  const shiftLog = await prisma.shiftLog.findUnique({ where: { id: shiftId }, include: { nozzle: { include: { pump: true } } } });
  if (!shiftLog || shiftLog.tenantId !== actor.tenantId || shiftLog.nozzle.pump.stationId !== stationId) {
    throw new DomainError(404, "not_found", "Shift log not found.");
  }
  if (shiftLog.closingMeter !== null) throw new DomainError(400, "already_closed", "This shift log is already closed.");
  // STN-001: no changes to a date whose station day is submitted or later.
  await assertDayEditable(actor.tenantId, stationId, shiftLog.shiftDate.toISOString().slice(0, 10));

  const opening = Number(shiftLog.openingMeter);
  if (input.closingMeter < opening) {
    throw new DomainError(400, "invalid_meter_readings", `Closing meter reading (${input.closingMeter}) cannot be less than opening reading (${opening}).`);
  }
  const litersSold = input.closingMeter - opening;
  // Only an open shift is closed, so two devices closing it at once can't both win.
  const closed = await prisma.shiftLog.updateMany({
    where: { id: shiftId, tenantId: actor.tenantId, closingMeter: null },
    data: {
      closingMeter: input.closingMeter,
      openNozzleId: null,
      closingPhotoUrl: input.closingPhotoUrl ?? null,
      litersSold,
      declaredCash: input.declaredCash,
      declaredPos: input.declaredPos,
      declaredTransfer: input.declaredTransfer,
      closedAt: new Date(),
    },
  });
  if (!closed.count) throw new DomainError(400, "already_closed", "This shift log is already closed.");
  const shift = await prisma.shiftLog.findUniqueOrThrow({
    where: { id: shiftId },
    include: { attendant: { select: { id: true, email: true, firstName: true, lastName: true } } },
  });
  return { shift, litersSold };
}
