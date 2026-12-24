import { PERMISSIONS } from "@/lib/auth/guards";
import { defineRoute } from "@/lib/api/define-route";
import { BillingPolicySchema, getBillingPolicy, setBillingPolicy } from "@/lib/billing/policy";
import { auditBilling } from "@/lib/billing/console-audit";

export const dynamic = "force-dynamic";

/** Console: trial length, grace days, cancel windows, forecourt capture grace. */
export const GET = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_BILLING_READ.key },
  handler: async () => getBillingPolicy(0),
});

export const PATCH = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_BILLING_WRITE.key },
  body: BillingPolicySchema.partial(),
  handler: async ({ request, actor, body }) => {
    const result = await setBillingPolicy(body, actor.userId);
    await auditBilling(request, actor, "billing.policy.update", { type: "PlatformSetting", id: "billing.policy" }, result);
    return result.after;
  },
});
