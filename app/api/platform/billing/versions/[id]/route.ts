import { PERMISSIONS } from "@/lib/auth/guards";
import { defineRoute } from "@/lib/api/define-route";
import { activateVersion } from "@/lib/billing/console";
import { auditBilling } from "@/lib/billing/console-audit";

/** Activate a DRAFT price version (archives the previous active one). */
export const POST = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_BILLING_WRITE.key },
  handler: async ({ request, actor, params }) => {
    const v = await activateVersion(params.id);
    await auditBilling(request, actor, "billing.plan.version_activated", { type: "BillingPlanVersion", id: params.id });
    return { id: v.id, status: v.status };
  },
});
