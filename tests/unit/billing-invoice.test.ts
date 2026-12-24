import { describe, expect, it } from "vitest";
import { addInterval, buildInvoice, formatInvoiceNumber, prorate } from "@/lib/billing/invoice-builder";
import { applyBps, formatNaira } from "@/lib/billing/money";

const K = (n: number) => BigInt(n);

describe("BIL-006 invoice maths (kobo, BigInt)", () => {
  it("lines, VAT 7.5 % half-up, total", () => {
    const inv = buildInvoice(
      [
        { kind: "PLAN", description: "Growth (monthly)", quantity: 1, unitKobo: K(2_500_000) },
        { kind: "ADDON", description: "Extra station", quantity: 2, unitKobo: K(500_000) },
      ],
      750,
    );
    expect(inv.subtotalKobo).toBe(K(3_500_000));
    expect(inv.vatKobo).toBe(K(262_500));
    expect(inv.totalKobo).toBe(K(3_762_500));
  });
  it("rounds VAT half-up on odd kobo", () => {
    expect(applyBps(K(1), 7500)).toBe(K(1)); // 0.75 → 1
    expect(applyBps(K(6), 750)).toBe(K(0)); // 0.45 → 0
    expect(applyBps(K(7), 750)).toBe(K(1)); // 0.525 → 1
  });
  it("credits never make an invoice negative", () => {
    const inv = buildInvoice(
      [
        { kind: "PLAN", description: "Starter", quantity: 1, unitKobo: K(100) },
        { kind: "CREDIT", description: "Unused time", quantity: 1, unitKobo: K(-500) },
      ],
      750,
    );
    expect(inv.totalKobo).toBe(K(0));
  });
  it("formats numbers and naira", () => {
    expect(formatInvoiceNumber(2027, 123)).toBe("OT-2027-000123");
    expect(formatNaira(K(376_250_050))).toBe("₦3,762,500.50");
    expect(formatNaira(K(-5))).toBe("-₦0.05");
  });
});

describe("BIL-010 periods and proration", () => {
  it("adds months with month-end clamping", () => {
    expect(addInterval(new Date("2027-01-31T10:00:00Z"), "MONTH").toISOString()).toBe("2027-02-28T10:00:00.000Z");
    expect(addInterval(new Date("2028-01-31T00:00:00Z"), "MONTH").toISOString()).toBe("2028-02-29T00:00:00.000Z");
    expect(addInterval(new Date("2028-02-29T00:00:00Z"), "YEAR").toISOString()).toBe("2029-02-28T00:00:00.000Z");
  });
  it("prorates by remaining days", () => {
    const s = new Date("2027-04-01T00:00:00Z");
    const e = new Date("2027-05-01T00:00:00Z"); // 30 days
    expect(prorate(K(3_000_000), s, e, new Date("2027-04-16T00:00:00Z"))).toBe(K(1_500_000));
    expect(prorate(K(3_000_000), s, e, new Date("2027-04-30T12:00:00Z"))).toBe(K(100_000)); // started day counts
    expect(prorate(K(3_000_000), s, e, e)).toBe(K(0));
    expect(prorate(K(3_000_000), s, e, new Date("2027-03-01T00:00:00Z"))).toBe(K(3_000_000));
  });
});
