import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/guards";
import { defineRoute } from "@/lib/api/define-route";
import { voidInvoice } from "@/lib/billing/console-invoices";
import { auditBilling } from "@/lib/billing/console-audit";

/** CON-004: void an unpaid invoice (reason required and audited). */
export const POST = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_BILLING_WRITE.key },
  body: z.object({ reason: z.string().min(5).max(500) }),
  handler: async ({ request, actor, params, body }) => {
    const result = await voidInvoice(params.id, body.reason, actor.userId);
    await auditBilling(request, actor, "billing.invoice.void", { type: "BillingInvoice", id: params.id, tenantId: result.after.tenantId }, { ...result, reason: body.reason });
    return result.after;
  },
});
