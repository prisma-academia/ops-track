import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/guards";
import { defineRoute } from "@/lib/api/define-route";
import { giftPlan } from "@/lib/billing/console";
import { auditBilling } from "@/lib/billing/console-audit";

/** Gift N months of a plan at no charge (partners, pilots, goodwill); reason audited. */
export const POST = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_BILLING_WRITE.key },
  body: z.object({ planCode: z.string().min(1).max(40), months: z.number().int().min(1).max(24), reason: z.string().min(5).max(500) }),
  handler: async ({ request, actor, params, body }) => {
    const result = await giftPlan(params.tenantId, body.planCode, body.months);
    await auditBilling(request, actor, "billing.subscription.gift", { type: "BillingSubscription", tenantId: params.tenantId }, { ...body, ...result });
    return result;
  },
});
