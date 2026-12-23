import { ok } from "@/lib/api/respond";
import { handleError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { requirePlatformActor, PERMISSIONS } from "@/lib/auth/guards";
import { resendInvoice } from "@/lib/billing/console-invoices";
import { auditBilling } from "@/lib/billing/console-audit";

/** CON-004: e-mail an unpaid invoice to the workspace owners again. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireCsrf(request);
    const { id } = await params;
    const actor = await requirePlatformActor(PERMISSIONS.PLATFORM_BILLING_WRITE.key);
    const result = await resendInvoice(id);
    await auditBilling(request, actor, "billing.invoice.resend", { type: "BillingInvoice", id, tenantId: result.tenantId }, result);
    return ok({ queued: true });
  } catch (err) {
    return handleError(err);
  }
}
