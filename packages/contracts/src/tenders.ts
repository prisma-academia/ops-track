import { z } from "zod";
import { zUploadedFile } from "./common";

/** ARCH-011: money taken on a station day (STN-004), online and as the `tender.add` sync command. */
export const TENDER_METHODS = ["CASH", "POS", "TRANSFER", "CLIENT_ACCOUNT", "VOUCHER", "CREDIT_SALE"] as const;
export type TenderMethodName = (typeof TENDER_METHODS)[number];

export const TenderInput = z.object({
  method: z.enum(TENDER_METHODS),
  amount: z.number().min(0).max(1_000_000_000),
  reference: z.string().trim().max(120).optional().nullable(),
  evidenceUrl: zUploadedFile().optional().nullable(),
  note: z.string().trim().max(300).optional().nullable(),
});
export type Tender = z.infer<typeof TenderInput>;
