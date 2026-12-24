import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/guards";
import { defineRoute } from "@/lib/api/define-route";
import { adjustCredit } from "@/lib/billing/console";
import { auditBilling } from "@/lib/billing/console-audit";
import { creditNeedsApproval } from "@/lib/billing/four-eyes-rules";
import { requestApproval } from "@/lib/platform/four-eyes";

/**
 * Add or remove workspace credit. Signed kobo as a string ("-50000" removes ₦500).
 * CON-004: ₦100,000 or more either way files a four-eyes request instead
 * (outcome "approval_requested"); a different staff member approves it.
 */
export const POST = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_BILLING_WRITE.key },
  body: z.object({ amountKobo: z.string().regex(/^-?\d{1,13}$/), note: z.string().min(5).max(500) }),
  status: 201,
  handler: async ({ request, actor, params, body }) => {
    const amount = BigInt(body.amountKobo);
    if (creditNeedsApproval(amount)) {
      const approval = await requestApproval({ kind: "billing.credit_adjust", tenantId: params.tenantId, targetType: "Tenant", targetId: params.tenantId, payload: { amountKobo: body.amountKobo, note: body.note }, reason: body.note, requestedById: actor.userId });
      await auditBilling(request, actor, "billing.credit.adjust.requested", { type: "PlatformApproval", id: approval.id, tenantId: params.tenantId }, body);
      return { outcome: "approval_requested", approvalId: approval.id, expiresAt: approval.expiresAt.toISOString() };
    }
    const entry = await adjustCredit(params.tenantId, amount, body.note, actor.userId);
    await auditBilling(request, actor, "billing.credit.adjust", { type: "TenantCreditEntry", id: entry.id, tenantId: params.tenantId }, body);
    return { outcome: "done", id: entry.id };
  },
});
