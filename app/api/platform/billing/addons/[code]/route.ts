import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/guards";
import { defineRoute } from "@/lib/api/define-route";
import { updateAddon } from "@/lib/billing/console";
import { auditBilling } from "@/lib/billing/console-audit";

const Body = z.object({
  name: z.string().min(1).max(100).optional(),
  unitPriceKobo: z.union([z.string().regex(/^\d{1,13}$/), z.number().int().min(0)]).optional(),
  status: z.enum(["DRAFT", "ACTIVE", "ARCHIVED"]).optional(),
});

/** Q6: a price rise e-mails current holders and reaches them after 30 days; the answer says how many. */
export const PATCH = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_BILLING_WRITE.key },
  body: Body,
  handler: async ({ request, actor, params, body }) => {
    const a = await updateAddon(params.code, { ...body, unitPriceKobo: body.unitPriceKobo === undefined ? undefined : BigInt(body.unitPriceKobo) }, actor.userId);
    await auditBilling(request, actor, "billing.addon.update", { type: "BillingAddon", id: a.id }, { ...body, priceChange: a.priceChange });
    return { code: a.code, status: a.status, priceChange: a.priceChange };
  },
});
