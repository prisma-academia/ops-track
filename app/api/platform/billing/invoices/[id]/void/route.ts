import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/guards";
import { defineRoute } from "@/lib/api/define-route";
import { invoiceForVoid, voidInvoice } from "@/lib/billing/console-invoices";
import { auditBilling } from "@/lib/billing/console-audit";
import { voidNeedsApproval } from "@/lib/billing/four-eyes-rules";
import { requestApproval } from "@/lib/platform/four-eyes";

/**
 * CON-004: void an unpaid invoice (reason required and audited). An invoice of
 * ₦100,000 or more files a four-eyes request instead (outcome
 * "approval_requested"); a different billing:write staff member approves it.
 */
export const POST = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_BILLING_WRITE.key },
  body: z.object({ reason: z.string().min(5).max(500) }),
  handler: async ({ request, actor, params, body }) => {
    const inv = await invoiceForVoid(params.id);
    if (voidNeedsApproval(inv.totalKobo)) {
      const approval = await requestApproval({ kind: "billing.invoice_void", tenantId: inv.tenantId, targetType: "BillingInvoice", targetId: inv.id, payload: { reason: body.reason, number: inv.number, totalKobo: inv.totalKobo.toString() }, reason: body.reason, requestedById: actor.userId });
      await auditBilling(request, actor, "billing.invoice.void.requested", { type: "PlatformApproval", id: approval.id, tenantId: inv.tenantId }, { invoiceId: inv.id, number: inv.number, reason: body.reason });
      return { outcome: "approval_requested" as const, approvalId: approval.id, expiresAt: approval.expiresAt.toISOString() };
    }
    const result = await voidInvoice(params.id, body.reason, actor.userId);
    await auditBilling(request, actor, "billing.invoice.void", { type: "BillingInvoice", id: params.id, tenantId: result.after.tenantId }, { ...result, reason: body.reason });
    return { outcome: "done" as const, ...result.after };
  },
});
