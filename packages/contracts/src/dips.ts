import { z } from "zod";

/** ARCH-011: a tank dip (`RecordDip` in `todov1/08` §8), online and as the `dip.record` sync command. */
export const DIPPING_TYPES = ["OPENING", "CLOSING"] as const;

export const RecordDipInput = z
  .object({
    tankId: z.string().min(1),
    /** Litres, or (STN-002) the dip in cm with the tank's strapping chart. */
    dippingLiters: z.coerce.number().nonnegative().optional(),
    dipCm: z.coerce.number().nonnegative().max(2000).optional(),
    waterCm: z.coerce.number().nonnegative().max(2000).optional(),
    temperatureC: z.coerce.number().min(-10).max(60).optional(),
    dippingType: z.enum(DIPPING_TYPES).optional(),
    reason: z.string().min(1),
    pricePerLiter: z.coerce.number().positive().optional(),
  })
  .refine((b) => b.dippingLiters !== undefined || b.dipCm !== undefined, { message: "Enter the dip in litres or in centimetres.", path: ["dippingLiters"] });
export type RecordDip = z.infer<typeof RecordDipInput>;
