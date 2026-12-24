import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/guards";
import { defineRoute } from "@/lib/api/define-route";
import { grantTrial } from "@/lib/billing/console";
import { auditBilling } from "@/lib/billing/console-audit";

/** Start a fresh trial (never for a paying workspace); reason audited. */
export const POST = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_BILLING_WRITE.key },
  body: z.object({ days: z.number().int().min(1).max(90), reason: z.string().min(5).max(500) }),
  handler: async ({ request, actor, params, body }) => {
    const result = await grantTrial(params.tenantId, body.days);
    await auditBilling(request, actor, "billing.subscription.trial", { type: "BillingSubscription", tenantId: params.tenantId }, { ...body, ...result });
    return result;
  },
});
