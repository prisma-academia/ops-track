import { z } from "zod";

/**
 * INV-003 / ARCH-011: inter-station stock transfers, online and as the
 * `transfer.send` / `transfer.receive` sync commands.
 */
export const SendTransferBody = z.object({
  fromTankId: z.string().min(1),
  toStationId: z.string().min(1),
  toTankId: z.string().optional().nullable(),
  litres: z.coerce.number().positive().max(1_000_000),
  sentAt: z.coerce.date().optional().nullable(),
  reference: z.string().trim().max(80).optional().nullable(),
  note: z.string().trim().max(500).optional().nullable(),
});
export type SendTransfer = z.infer<typeof SendTransferBody>;

export const ReceiveTransferBody = z.object({
  toTankId: z.string().optional().nullable(),
  litresReceived: z.coerce.number().min(0).max(1_000_000),
  receivedAt: z.coerce.date().optional().nullable(),
  note: z.string().trim().max(500).optional().nullable(),
});
export type ReceiveTransfer = z.infer<typeof ReceiveTransferBody>;
