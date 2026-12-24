import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/guards";
import { defineRoute } from "@/lib/api/define-route";
import { setCouponStatus } from "@/lib/billing/coupons";
import { auditBilling } from "@/lib/billing/console-audit";

/** CON-004: archive (stop new redemptions) or re-activate a coupon. */
export const PATCH = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_BILLING_WRITE.key },
  body: z.object({ status: z.enum(["ACTIVE", "ARCHIVED"]) }),
  handler: async ({ request, actor, params, body }) => {
    const result = await setCouponStatus(params.id, body.status);
    await auditBilling(request, actor, "billing.coupon.status", { type: "BillingCoupon", id: params.id }, result);
    return result.after;
  },
});
