import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/guards";
import { defineRoute } from "@/lib/api/define-route";
import { createPlanVersion } from "@/lib/billing/console";
import { auditBilling } from "@/lib/billing/console-audit";
import { koboJson } from "@/lib/billing/money";

const Body = z.object({
  priceKobo: z.union([z.string().regex(/^\d{1,13}$/), z.number().int().min(0)]),
  interval: z.enum(["MONTH", "YEAR"]).default("MONTH"),
  trialDays: z.number().int().min(0).max(90).default(14),
  entitlements: z.record(z.string(), z.unknown()),
  activate: z.boolean().default(false),
});

/** D-04/BIL-004: set a price by creating a new immutable plan version. */
export const POST = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_BILLING_WRITE.key },
  body: Body,
  status: 201,
  handler: async ({ request, actor, params, body }) => {
    const code = params.code;
    const v = await createPlanVersion(code, { ...body, priceKobo: BigInt(body.priceKobo) });
    await auditBilling(request, actor, "billing.plan.version_created", { type: "BillingPlanVersion", id: v.id }, { code, ...body });
    return { id: v.id, version: v.version, status: v.status, priceKobo: koboJson(v.priceKobo) };
  },
});
