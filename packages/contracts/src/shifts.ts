import { z } from "zod";
import { zUploadedFile } from "./common";

/** ARCH-011: nozzle shifts (`RecordMeter` in `todov1/08` §8), online and as the `shift.open` / `shift.close` sync commands. */

/** Opening meter reading for a nozzle. */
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
export type OpenShift = z.infer<typeof OpenShiftInput>;

/** Closing meter reading and the attendant's declarations. */
export const CloseShiftInput = z.object({
  closingMeter: z.coerce.number().nonnegative(),
  declaredCash: z.coerce.number().nonnegative(),
  declaredPos: z.coerce.number().nonnegative(),
  declaredTransfer: z.coerce.number().nonnegative(),
  closingPhotoUrl: zUploadedFile().optional().nullable(),
});
export type CloseShift = z.infer<typeof CloseShiftInput>;
