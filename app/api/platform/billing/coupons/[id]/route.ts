import { z } from "zod";
import { ok } from "@/lib/api/respond";
import { handleError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { requirePlatformActor, PERMISSIONS } from "@/lib/auth/guards";
import { setCouponStatus } from "@/lib/billing/coupons";
import { auditBilling } from "@/lib/billing/console-audit";

const Body = z.object({ status: z.enum(["ACTIVE", "ARCHIVED"]) });

/** CON-004: archive (stop new redemptions) or re-activate a coupon. */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireCsrf(request);
    const { id } = await params;
    const actor = await requirePlatformActor(PERMISSIONS.PLATFORM_BILLING_WRITE.key);
    const body = Body.parse(await request.json());
    const result = await setCouponStatus(id, body.status);
    await auditBilling(request, actor, "billing.coupon.status", { type: "BillingCoupon", id }, result);
    return ok(result.after);
  } catch (err) {
    return handleError(err);
  }
}
