import { z } from "zod";
import { ok } from "@/lib/api/respond";
import { handleError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { requirePlatformActor, PERMISSIONS } from "@/lib/auth/guards";
import { createCoupon, listCoupons } from "@/lib/billing/coupons";
import { auditBilling } from "@/lib/billing/console-audit";

export const dynamic = "force-dynamic";

const Body = z.object({
  code: z.string().min(3).max(32),
  name: z.string().min(1).max(120),
  percentOffBps: z.number().int().min(1).max(10_000).nullish(),
  // Kobo as a decimal string (BigInt does not travel in JSON).
  amountOffKobo: z.string().regex(/^\d{1,13}$/).nullish(),
  duration: z.enum(["ONCE", "REPEATING", "FOREVER"]),
  durationPeriods: z.number().int().min(1).max(36).nullish(),
  maxRedemptions: z.number().int().min(1).max(1_000_000).nullish(),
  redeemBy: z.iso.datetime().nullish(),
  planCodes: z.array(z.string().min(1).max(64)).max(20).optional(),
});

/** CON-004: coupon catalogue. */
export async function GET() {
  try {
    await requirePlatformActor(PERMISSIONS.PLATFORM_BILLING_READ.key);
    return ok({ coupons: await listCoupons() });
  } catch (err) {
    return handleError(err);
  }
}

export async function POST(request: Request) {
  try {
    await requireCsrf(request);
    const actor = await requirePlatformActor(PERMISSIONS.PLATFORM_BILLING_WRITE.key);
    const body = Body.parse(await request.json());
    const coupon = await createCoupon(
      {
        ...body,
        amountOffKobo: body.amountOffKobo ? BigInt(body.amountOffKobo) : null,
        redeemBy: body.redeemBy ? new Date(body.redeemBy) : null,
      },
      actor.userId,
    );
    await auditBilling(request, actor, "billing.coupon.create", { type: "BillingCoupon", id: coupon.id }, coupon);
    return ok(coupon, undefined, 201);
  } catch (err) {
    return handleError(err);
  }
}
