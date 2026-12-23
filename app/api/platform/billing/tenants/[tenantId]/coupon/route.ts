import { z } from "zod";
import { ok } from "@/lib/api/respond";
import { handleError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { requirePlatformActor, PERMISSIONS } from "@/lib/auth/guards";
import { couponByCode, endCoupon, grantCoupon } from "@/lib/billing/coupons";
import { describeCoupon } from "@/lib/billing/coupon-rules";
import { couponNeedsApproval } from "@/lib/billing/four-eyes-rules";
import { requestApproval } from "@/lib/platform/four-eyes";
import { auditBilling } from "@/lib/billing/console-audit";

const Grant = z.object({ code: z.string().min(3).max(32), reason: z.string().min(5).max(500) });
const End = z.object({ reason: z.string().min(5).max(500) });

/**
 * CON-004: apply a coupon to a workspace; it discounts its next period invoices.
 * A coupon of 50% or more, ₦50,000 or more, or forever files a four-eyes
 * request instead (outcome "approval_requested").
 */
export async function POST(request: Request, { params }: { params: Promise<{ tenantId: string }> }) {
  try {
    await requireCsrf(request);
    const { tenantId } = await params;
    const actor = await requirePlatformActor(PERMISSIONS.PLATFORM_BILLING_WRITE.key);
    const body = Grant.parse(await request.json());
    const coupon = await couponByCode(body.code);
    if (couponNeedsApproval(coupon)) {
      const approval = await requestApproval({ kind: "billing.coupon_grant", tenantId, targetType: "Tenant", targetId: tenantId, payload: { code: coupon.code, describe: describeCoupon(coupon) }, reason: body.reason, requestedById: actor.userId });
      await auditBilling(request, actor, "billing.coupon.grant.requested", { type: "PlatformApproval", id: approval.id, tenantId }, { code: coupon.code, reason: body.reason });
      return ok({ outcome: "approval_requested", approvalId: approval.id, expiresAt: approval.expiresAt.toISOString() }, undefined, 201);
    }
    const result = await grantCoupon(tenantId, body.code, actor.userId);
    await auditBilling(request, actor, "billing.coupon.grant", { type: "BillingCouponRedemption", id: result.id, tenantId }, { ...result, reason: body.reason });
    return ok({ outcome: "done", ...result }, undefined, 201);
  } catch (err) {
    return handleError(err);
  }
}

/** CON-004: stop the workspace's active coupon (issued invoices keep their discount). */
export async function DELETE(request: Request, { params }: { params: Promise<{ tenantId: string }> }) {
  try {
    await requireCsrf(request);
    const { tenantId } = await params;
    const actor = await requirePlatformActor(PERMISSIONS.PLATFORM_BILLING_WRITE.key);
    const body = End.parse(await request.json());
    const result = await endCoupon(tenantId, body.reason);
    await auditBilling(request, actor, "billing.coupon.end", { type: "BillingCouponRedemption", id: result.id, tenantId }, { ...result, reason: body.reason });
    return ok(result);
  } catch (err) {
    return handleError(err);
  }
}
