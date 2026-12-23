import { z } from "zod";
import { zUploadedFile } from "@/lib/storage/file-ref";
import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { hasPermission, PERMISSIONS, type TenantActor } from "@/lib/auth/permissions";
import { assertDayEditable } from "./day";
import { checkOpeningReading } from "./meters";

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

export const OpenShiftInput = z.object({
  id: z.string().optional(),
  nozzleId: z.string().min(1),
  attendantId: z.string().min(1),
  openingMeter: z.coerce.number().nonnegative(),
  shiftDate: z.string().transform((v) => new Date(v)),
  /** STN-003: required when the opening reading is below the nozzle's last closing. */
  meterResetReason: z.string().trim().max(300).optional().nullable(),
  openingPhotoUrl: zUploadedFile().optional().nullable(),
});

/**
 * Open a nozzle shift with its opening meter reading. Shared by the shift
 * route and offline sync (ARCH-009). The reading must continue from the
 * nozzle's last closing (STN-003) and the date's station day must be open.
 */
export async function openShift(actor: TenantActor, stationId: string, body: z.infer<typeof OpenShiftInput>) {
  if (!hasPermission(actor, PERMISSIONS.TENANT_SHIFTS_WRITE.key)) throw new DomainError(403, "forbidden", "You don't have permission to do that.");
  const station = await prisma.station.findUnique({ where: { id: stationId } });
  if (!station || station.tenantId !== actor.tenantId) throw new DomainError(404, "not_found", "Station not found.");

  const nozzle = await prisma.nozzle.findUnique({ where: { id: body.nozzleId }, include: { pump: true } });
  if (!nozzle || nozzle.tenantId !== actor.tenantId || nozzle.pump.stationId !== stationId) {
    throw new DomainError(400, "invalid_nozzle", "Nozzle does not belong to this station.");
  }
  const attendant = await prisma.tenantUser.findUnique({ where: { id: body.attendantId } });
  if (!attendant || attendant.tenantId !== actor.tenantId) {
    throw new DomainError(400, "invalid_attendant", "Attendant does not exist in this tenant.");
  }
  const ongoingShift = await prisma.shiftLog.findFirst({ where: { nozzleId: body.nozzleId, closingMeter: null } });
  if (ongoingShift) throw new DomainError(400, "active_shift_exists", "An active shift is already running on this nozzle.");

  // STN-003: the shift's date must still be open, and the reading must continue from the last one.
  await assertDayEditable(actor.tenantId, stationId, body.shiftDate.toISOString().slice(0, 10));
  const continuity = await checkOpeningReading(body.nozzleId, body.openingMeter, body.meterResetReason);
  const isReset = continuity.previous !== null && body.openingMeter < continuity.previous;

  try {
    const shiftLog = await prisma.shiftLog.create({
      data: {
        openNozzleId: body.nozzleId,
        meterResetReason: isReset ? body.meterResetReason!.trim() : null,
        openingPhotoUrl: body.openingPhotoUrl ?? null,
        id: body.id,
        tenantId: actor.tenantId,
        nozzleId: body.nozzleId,
        attendantId: body.attendantId,
        openingMeter: body.openingMeter,
        closingMeter: null,
        litersSold: null,
        declaredCash: null,
        declaredPos: null,
        declaredTransfer: null,
        shiftDate: body.shiftDate,
      },
    });
    return { shiftLog, previousClosingMeter: continuity.previous, unmeteredLitres: continuity.unmeteredLitres };
  } catch (e) {
    // The open-nozzle unique index: another device opened this nozzle first.
    if ((e as { code?: string }).code === "P2002") throw new DomainError(400, "active_shift_exists", "An active shift is already running on this nozzle.");
    throw e;
  }
}
