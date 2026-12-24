import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { koboJson } from "./money";
import { couponByCode, grantCouponTx, liveRedemption } from "./coupons";
import { describeCoupon } from "./coupon-rules";
import { couponNeedsApproval } from "./four-eyes-rules";

/**
 * CON-004 (follow-up): the owner's side of coupons. Billing shows the coupon
 * running on the workspace, and the owner can enter a code before choosing a
 * plan (the discount lands on the next SUBSCRIPTION or RENEWAL invoice, as
 * for a console grant). Codes the console would need a second staff member
 * for (forever, 50% or more, NGN 50,000 or more per period) can't be
 * redeemed by the owner: support applies them. Call with the tenant context
 * bound.
 */
export type OwnerCoupon = {
  code: string;
  name: string;
  description: string;
  percentOffBps: number | null;
  amountOffKobo: string | null;
  /** Periods it covers (null = every period) and periods already used. */
  periods: number | null;
  used: number;
  planCodes: string[];
};

export async function ownerCouponView(tenantId: string): Promise<OwnerCoupon | null> {
  const r = await liveRedemption(prisma, tenantId);
  if (!r) return null;
  return {
    code: r.coupon.code,
    name: r.coupon.name,
    description: describeCoupon(r.coupon),
    percentOffBps: r.coupon.percentOffBps,
    amountOffKobo: koboJson(r.coupon.amountOffKobo),
    periods: r.periods,
    used: r.used,
    planCodes: r.coupon.planCodes,
  };
}

export async function redeemOwnerCoupon(tenantId: string, userId: string, rawCode: string): Promise<OwnerCoupon> {
  let coupon;
  try {
    coupon = await couponByCode(rawCode);
  } catch (err) {
    // Same answer for unknown and unusable codes so codes can't be probed.
    if (err instanceof DomainError && err.status === 404) throw new DomainError(404, "coupon_not_found", "That code isn't valid. Check it and try again.");
    throw err;
  }
  if (coupon.status !== "ACTIVE") throw new DomainError(404, "coupon_not_found", "That code isn't valid. Check it and try again.");
  if (couponNeedsApproval(coupon)) throw new DomainError(409, "coupon_needs_support", "This code has to be applied by OpsTrack support. Contact support from the Help page and quote the code.");
  await prisma.$transaction((tx) => grantCouponTx(tx, tenantId, coupon.code, userId));
  const view = await ownerCouponView(tenantId);
  if (!view) throw new DomainError(409, "coupon_not_available", "This coupon can't be used on this workspace.");
  return view;
}
