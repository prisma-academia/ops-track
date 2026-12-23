const ZERO = BigInt(0);

/**
 * CON-004 / todov1/22 §2.1: which console money actions need a second staff
 * member. Pure. Below the thresholds the action runs at once (billing:write,
 * a reason, audited); at or above them the console files a PlatformApproval
 * and the action runs when someone else approves it.
 */

/** ₦100,000 added or removed in one adjustment. */
export const CREDIT_FOUR_EYES_KOBO = BigInt(10_000_000);
/** 50% off. */
export const COUPON_FOUR_EYES_PERCENT_BPS = 5000;
/** ₦50,000 off per period. */
export const COUPON_FOUR_EYES_AMOUNT_KOBO = BigInt(5_000_000);

export function creditNeedsApproval(amountKobo: bigint): boolean {
  return (amountKobo < ZERO ? -amountKobo : amountKobo) >= CREDIT_FOUR_EYES_KOBO;
}

export function couponNeedsApproval(c: { duration: string; percentOffBps: number | null; amountOffKobo: bigint | null }): boolean {
  if (c.duration === "FOREVER") return true;
  if ((c.percentOffBps ?? 0) >= COUPON_FOUR_EYES_PERCENT_BPS) return true;
  return (c.amountOffKobo ?? ZERO) >= COUPON_FOUR_EYES_AMOUNT_KOBO;
}

/** ₦100,000 or more on the invoice (total, VAT included): voiding it needs a second staff member. */
export const VOID_FOUR_EYES_KOBO = BigInt(10_000_000);

export function voidNeedsApproval(totalKobo: bigint): boolean {
  return totalKobo >= VOID_FOUR_EYES_KOBO;
}
