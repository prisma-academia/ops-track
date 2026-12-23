import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/guards";
import { defineRoute } from "@/lib/api/define-route";
import { reviewSettlement } from "@/lib/billing/settlements";
import { auditBilling } from "@/lib/billing/console-audit";

/** BIL-015: mark a statement that did not reconcile as reviewed (what was done, audited). */
export const POST = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_BILLING_WRITE.key },
  body: z.object({ note: z.string().trim().min(3).max(1000) }),
  handler: async ({ request, actor, params, body }) => {
    const r = await reviewSettlement(params.id, actor.userId, body.note);
    await auditBilling(request, actor, "billing.settlement.reviewed", { type: "BillingSettlement", id: params.id }, { ...r, note: body.note });
    return r.after;
  },
});
