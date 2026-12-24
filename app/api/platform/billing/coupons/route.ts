import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/guards";
import { defineRoute } from "@/lib/api/define-route";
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
export const GET = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_BILLING_READ.key },
  handler: async () => ({ coupons: await listCoupons() }),
});

export const POST = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_BILLING_WRITE.key },
  body: Body,
  status: 201,
  handler: async ({ request, actor, body }) => {
    const coupon = await createCoupon(
      {
        ...body,
        amountOffKobo: body.amountOffKobo ? BigInt(body.amountOffKobo) : null,
        redeemBy: body.redeemBy ? new Date(body.redeemBy) : null,
      },
      actor.userId,
    );
    await auditBilling(request, actor, "billing.coupon.create", { type: "BillingCoupon", id: coupon.id }, coupon);
    return coupon;
  },
});
