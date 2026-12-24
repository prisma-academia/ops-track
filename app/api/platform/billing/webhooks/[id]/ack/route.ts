import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/guards";
import { defineRoute } from "@/lib/api/define-route";
import { acknowledgeException } from "@/lib/billing/console";
import { auditBilling } from "@/lib/billing/console-audit";

/** BIL-014: mark a late/over/reversed payment as reviewed (note required). */
export const POST = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_BILLING_WRITE.key },
  body: z.object({ note: z.string().min(3).max(1000) }),
  handler: async ({ request, actor, params, body }) => {
    await acknowledgeException(params.id, actor.userId);
    await auditBilling(request, actor, "billing.exception.reviewed", { type: "WebhookEvent", id: params.id }, body);
    return { reviewed: true };
  },
});
