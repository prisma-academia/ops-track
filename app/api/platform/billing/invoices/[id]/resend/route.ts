import { PERMISSIONS } from "@/lib/auth/guards";
import { defineRoute } from "@/lib/api/define-route";
import { resendInvoice } from "@/lib/billing/console-invoices";
import { auditBilling } from "@/lib/billing/console-audit";

/** CON-004: e-mail an unpaid invoice to the workspace owners again. */
export const POST = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_BILLING_WRITE.key },
  handler: async ({ request, actor, params }) => {
    const result = await resendInvoice(params.id);
    await auditBilling(request, actor, "billing.invoice.resend", { type: "BillingInvoice", id: params.id, tenantId: result.tenantId }, result);
    return { queued: true };
  },
});
