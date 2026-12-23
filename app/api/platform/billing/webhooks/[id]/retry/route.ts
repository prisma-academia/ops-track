import { PERMISSIONS } from "@/lib/auth/guards";
import { defineRoute } from "@/lib/api/define-route";
import { retryWebhookEvent } from "@/lib/billing/console";
import { auditBilling } from "@/lib/billing/console-audit";

/** BIL-014: re-run a stored provider event that failed to process. */
export const POST = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_BILLING_WRITE.key },
  handler: async ({ request, actor, params }) => {
    const outcome = await retryWebhookEvent(params.id);
    await auditBilling(request, actor, "billing.webhook.retry", { type: "WebhookEvent", id: params.id }, { outcome });
    return { outcome };
  },
});
