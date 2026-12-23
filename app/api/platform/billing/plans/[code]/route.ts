import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/guards";
import { defineRoute } from "@/lib/api/define-route";
import { setPlanStatus } from "@/lib/billing/console";
import { auditBilling } from "@/lib/billing/console-audit";

/** Publish / withdraw a plan from the tenant catalogue. */
export const PATCH = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_BILLING_WRITE.key },
  body: z.object({ status: z.enum(["DRAFT", "ACTIVE", "ARCHIVED"]) }),
  handler: async ({ request, actor, params, body }) => {
    const plan = await setPlanStatus(params.code, body.status);
    await auditBilling(request, actor, "billing.plan.status", { type: "BillingPlan", id: plan.id }, body);
    return { code: plan.code, status: plan.status };
  },
});
