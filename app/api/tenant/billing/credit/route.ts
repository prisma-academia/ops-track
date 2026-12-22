import { z } from "zod";
import { ok } from "@/lib/api/respond";
import { handleError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { payerFor, requireBillingOwner } from "@/lib/billing/tenant-api";
import { startCreditTopUp } from "@/lib/billing/checkout";

// Kobo as a decimal string or integer (no floats).
const Body = z.object({ amountKobo: z.union([z.string().regex(/^\d{1,13}$/), z.number().int().positive()]) });

/** BIL-009: prepay credit through Yusr; renewals settle from it automatically. */
export async function POST(request: Request) {
  try {
    await requireCsrf(request);
    const actor = await requireBillingOwner();
    const body = Body.parse(await request.json());
    return ok(await startCreditTopUp(actor.tenantId, BigInt(body.amountKobo), await payerFor(actor)));
  } catch (err) {
    return handleError(err);
  }
}
