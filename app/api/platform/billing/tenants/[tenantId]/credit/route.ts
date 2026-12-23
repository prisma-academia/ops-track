import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/guards";
import { defineRoute } from "@/lib/api/define-route";
import { adjustCredit } from "@/lib/billing/console";
import { auditBilling } from "@/lib/billing/console-audit";

/** Add or remove workspace credit. Signed kobo as a string ("-50000" removes ₦500). */
export const POST = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_BILLING_WRITE.key },
  body: z.object({ amountKobo: z.string().regex(/^-?\d{1,13}$/), note: z.string().min(5).max(500) }),
  status: 201,
  handler: async ({ request, actor, params, body }) => {
    const entry = await adjustCredit(params.tenantId, BigInt(body.amountKobo), body.note, actor.userId);
    await auditBilling(request, actor, "billing.credit.adjust", { type: "TenantCreditEntry", id: entry.id, tenantId: params.tenantId }, body);
    return { id: entry.id };
  },
});
