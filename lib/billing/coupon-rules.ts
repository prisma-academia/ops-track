import { applyBps, ZERO } from "./money";

/** CON-004: pure coupon rules (no database), shared by the console and invoice issuing. */

export type CouponDuration = "ONCE" | "REPEATING" | "FOREVER";

export type CouponInput = {
  code: string;
  name: string;
  percentOffBps?: number | null;
  amountOffKobo?: bigint | null;
  duration: CouponDuration;
  durationPeriods?: number | null;
  maxRedemptions?: number | null;
  redeemBy?: Date | null;
  planCodes?: string[];
};

/** Kinds of invoice a coupon discounts: one per billing period. */
export const COUPON_INVOICE_KINDS = ["SUBSCRIPTION", "RENEWAL"] as const;

const CODE_RE = /^[A-Z0-9][A-Z0-9_-]{2,31}$/;

export function normalizeCouponCode(code: string): string {
  return code.trim().toUpperCase();
}

/** Business rules for a new coupon; returns the first problem or null. */
export function couponInputProblem(input: CouponInput, now = new Date()): string | null {
  if (!CODE_RE.test(normalizeCouponCode(input.code))) return "Code: 3 to 32 letters, digits, - or _.";
  if (!input.name.trim()) return "Give the coupon a name.";
  const hasPct = input.percentOffBps !== null && input.percentOffBps !== undefined;
  const hasAmt = input.amountOffKobo !== null && input.amountOffKobo !== undefined;
  if (hasPct === hasAmt) return "Set either a percentage or a fixed amount off, not both.";
  if (hasPct && (!Number.isInteger(input.percentOffBps) || input.percentOffBps! < 1 || input.percentOffBps! > 10_000)) return "Percentage must be between 0.01% and 100%.";
  if (hasAmt && input.amountOffKobo! <= ZERO) return "Fixed amount must be more than ₦0.";
  if (input.duration === "REPEATING") {
    if (!Number.isInteger(input.durationPeriods) || input.durationPeriods! < 1 || input.durationPeriods! > 36) return "Repeating coupons run for 1 to 36 periods.";
  } else if (input.durationPeriods !== null && input.durationPeriods !== undefined) {
    return "Only repeating coupons take a number of periods.";
  }
  if (input.maxRedemptions !== null && input.maxRedemptions !== undefined && (!Number.isInteger(input.maxRedemptions) || input.maxRedemptions < 1)) return "Max redemptions must be 1 or more.";
  if (input.redeemBy && input.redeemBy <= now) return "The redeem-by date must be in the future.";
  return null;
}

/** Periods a redemption covers: ONCE = 1, REPEATING = N, FOREVER = null (unlimited). */
export function periodsFor(duration: CouponDuration, durationPeriods: number | null): number | null {
  if (duration === "FOREVER") return null;
  if (duration === "ONCE") return 1;
  return durationPeriods ?? 1;
}

/** Discount (kobo, ≥ 0) on a pre-VAT base: % rounded half-up, fixed capped at the base. */
export function couponDiscountKobo(coupon: { percentOffBps: number | null; amountOffKobo: bigint | null }, baseKobo: bigint): bigint {
  if (baseKobo <= ZERO) return ZERO;
  if (coupon.percentOffBps !== null) return applyBps(baseKobo, coupon.percentOffBps);
  if (coupon.amountOffKobo !== null) return coupon.amountOffKobo < baseKobo ? coupon.amountOffKobo : baseKobo;
  return ZERO;
}

export function describeCoupon(c: { code: string; percentOffBps: number | null; amountOffKobo: bigint | null }): string {
  if (c.percentOffBps !== null) {
    const pct = c.percentOffBps / 100;
    return `Coupon ${c.code} (${Number.isInteger(pct) ? pct : pct.toFixed(2)}% off)`;
  }
  return `Coupon ${c.code}`;
}
