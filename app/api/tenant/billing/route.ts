import { ok } from "@/lib/api/respond";
import { handleError } from "@/lib/api/errors";
import { billingOverview, requireBillingOwner } from "@/lib/billing/tenant-api";

export const dynamic = "force-dynamic";

/** SS-006: subscription, access banner, credit, usage vs limits, invoices, purchasable catalogue. */
export async function GET() {
  try {
    const actor = await requireBillingOwner();
    return ok(await billingOverview(actor.tenantId));
  } catch (err) {
    return handleError(err);
  }
}
