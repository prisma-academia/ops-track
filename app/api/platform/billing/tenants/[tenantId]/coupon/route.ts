import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/guards";
import { defineRoute } from "@/lib/api/define-route";
import { endCoupon, grantCoupon } from "@/lib/billing/coupons";
import { auditBilling } from "@/lib/billing/console-audit";

const Grant = z.object({ code: z.string().min(3).max(32), reason: z.string().min(5).max(500) });
const End = z.object({ reason: z.string().min(5).max(500) });

/** CON-004: apply a coupon to a workspace; it discounts its next period invoices. */
export const POST = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_BILLING_WRITE.key },
  body: Grant,
  status: 201,
  handler: async ({ request, actor, params, body }) => {
    const tenantId = params.tenantId;
    const result = await grantCoupon(tenantId, body.code, actor.userId);
    await auditBilling(request, actor, "billing.coupon.grant", { type: "BillingCouponRedemption", id: result.id, tenantId }, { ...result, reason: body.reason });
    return result;
  },
});

/** CON-004: stop the workspace's active coupon (issued invoices keep their discount). */
export const DELETE = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_BILLING_WRITE.key },
  body: End,
  handler: async ({ request, actor, params, body }) => {
    const tenantId = params.tenantId;
    const result = await endCoupon(tenantId, body.reason);
    await auditBilling(request, actor, "billing.coupon.end", { type: "BillingCouponRedemption", id: result.id, tenantId }, { ...result, reason: body.reason });
    return result;
  },
});
