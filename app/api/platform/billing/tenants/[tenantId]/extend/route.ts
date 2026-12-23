import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/guards";
import { defineRoute } from "@/lib/api/define-route";
import { extendSubscription } from "@/lib/billing/console";
import { auditBilling } from "@/lib/billing/console-audit";

/** Goodwill / outage extension of a trial or paid period (reason audited; four-eyes = CON-003). */
export const POST = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_BILLING_WRITE.key },
  body: z.object({ days: z.number().int().min(1).max(366), reason: z.string().min(5).max(500) }),
  handler: async ({ request, actor, params, body }) => {
    const result = await extendSubscription(params.tenantId, body.days);
    await auditBilling(request, actor, "billing.subscription.extend", { type: "BillingSubscription", tenantId: params.tenantId }, { ...body, ...result });
    return result;
  },
});
