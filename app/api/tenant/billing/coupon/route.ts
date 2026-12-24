import { z } from "zod";
import { defineRoute } from "@/lib/api/define-route";
import { DomainError } from "@/lib/api/domain-error";
import { audit } from "@/lib/auth/audit";
import { selfServeBillingEnabled } from "@/lib/billing/access";
import { redeemOwnerCoupon } from "@/lib/billing/owner-coupon";

/** CON-004 (follow-up): the owner enters a coupon code on Billing; it discounts the next plan invoice. Audited; rate limited against code guessing. */
export const POST = defineRoute({
  auth: { kind: "tenant", ownerOnly: true, forbiddenMessage: "Only the workspace owner can manage billing." },
  rateLimit: { name: "billing-coupon-redeem", limit: 10, windowSeconds: 15 * 60 },
  body: z.object({ code: z.string().trim().min(3).max(32) }),
  handler: async ({ actor, body, meta }) => {
    if (!selfServeBillingEnabled()) throw new DomainError(404, "billing_not_enabled", "Online billing is not enabled.");
    const coupon = await redeemOwnerCoupon(actor.tenantId, actor.userId, body.code);
    await audit({
      actorType: "TENANT_USER",
      actorId: actor.userId,
      tenantId: actor.tenantId,
      action: "billing.coupon.redeem",
      targetType: "BillingCouponRedemption",
      after: { code: coupon.code, periods: coupon.periods },
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    return { coupon };
  },
});
