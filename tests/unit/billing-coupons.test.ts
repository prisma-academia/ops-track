import { describe, expect, it } from "vitest";
import { couponDiscountKobo, couponInputProblem, describeCoupon, normalizeCouponCode, periodsFor, type CouponInput } from "@/lib/billing/coupon-rules";
import { buildInvoice } from "@/lib/billing/invoice-builder";

const now = new Date("2027-01-10T00:00:00Z");
const base: CouponInput = { code: "pilot50", name: "Pilot", percentOffBps: 5000, duration: "ONCE" };

describe("CON-004 coupon rules", () => {
  it("normalises codes and accepts a valid percentage coupon", () => {
    expect(normalizeCouponCode("  pilot50 ")).toBe("PILOT50");
    expect(couponInputProblem(base, now)).toBeNull();
  });

  it("needs exactly one of percentage or fixed amount", () => {
    expect(couponInputProblem({ ...base, amountOffKobo: BigInt(1000) }, now)).toMatch(/either/);
    expect(couponInputProblem({ ...base, percentOffBps: null }, now)).toMatch(/either/);
  });

  it("checks ranges, periods and dates", () => {
    expect(couponInputProblem({ ...base, percentOffBps: 10_001 }, now)).toMatch(/Percentage/);
    expect(couponInputProblem({ ...base, percentOffBps: null, amountOffKobo: BigInt(0) }, now)).toMatch(/more than/);
    expect(couponInputProblem({ ...base, duration: "REPEATING" }, now)).toMatch(/1 to 36/);
    expect(couponInputProblem({ ...base, duration: "ONCE", durationPeriods: 3 }, now)).toMatch(/Only repeating/);
    expect(couponInputProblem({ ...base, redeemBy: new Date("2027-01-01T00:00:00Z") }, now)).toMatch(/future/);
    expect(couponInputProblem({ ...base, code: "x" }, now)).toMatch(/Code/);
  });

  it("periods per duration", () => {
    expect(periodsFor("ONCE", null)).toBe(1);
    expect(periodsFor("REPEATING", 6)).toBe(6);
    expect(periodsFor("FOREVER", null)).toBeNull();
  });

  it("percentage rounds half-up, fixed is capped at the base", () => {
    expect(couponDiscountKobo({ percentOffBps: 3333, amountOffKobo: null }, BigInt(2_500_000))).toBe(BigInt(833_250));
    expect(couponDiscountKobo({ percentOffBps: 1, amountOffKobo: null }, BigInt(5_000))).toBe(BigInt(1)); // 0.5 → 1
    expect(couponDiscountKobo({ percentOffBps: null, amountOffKobo: BigInt(9_000_000) }, BigInt(2_500_000))).toBe(BigInt(2_500_000));
    expect(couponDiscountKobo({ percentOffBps: 5000, amountOffKobo: null }, BigInt(0))).toBe(BigInt(0));
  });

  it("the discount reduces the VAT base", () => {
    const off = couponDiscountKobo({ percentOffBps: 5000, amountOffKobo: null }, BigInt(2_500_000));
    const inv = buildInvoice(
      [
        { kind: "PLAN", description: "Starter (monthly)", quantity: 1, unitKobo: BigInt(2_500_000) },
        { kind: "DISCOUNT", description: describeCoupon({ code: "PILOT50", percentOffBps: 5000, amountOffKobo: null }), quantity: 1, unitKobo: -off },
      ],
      750,
    );
    expect(inv.subtotalKobo).toBe(BigInt(1_250_000));
    expect(inv.vatKobo).toBe(BigInt(93_750));
    expect(inv.totalKobo).toBe(BigInt(1_343_750));
  });

  it("describes percentage coupons", () => {
    expect(describeCoupon({ code: "PILOT50", percentOffBps: 5000, amountOffKobo: null })).toBe("Coupon PILOT50 (50% off)");
    expect(describeCoupon({ code: "SAVE", percentOffBps: null, amountOffKobo: BigInt(100) })).toBe("Coupon SAVE");
  });
});
