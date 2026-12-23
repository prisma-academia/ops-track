import { describe, expect, it } from "vitest";
import { Prisma } from "@/lib/generated/prisma/client";
import { formatDate, formatDateTime, formatDecimal, formatLitres, formatMoney, formatPercent, formatTime } from "@/lib/format";
import { formatHumanReadableDate, formatShortCurrency, formatTimeOnly } from "@/lib/utils";

describe("UX-007 lib/format", () => {
  it("formats money from decimals, never floats", () => {
    expect(formatMoney(1234.5)).toBe("₦1,234.50");
    expect(formatMoney(new Prisma.Decimal("9999999999999.995"))).toBe("₦10,000,000,000,000.00");
    expect(formatMoney("-1500")).toBe("-₦1,500.00");
    expect(formatMoney("-0.001")).toBe("₦0.00");
    expect(formatMoney(0.1 + 0.2)).toBe("₦0.30");
    expect(formatMoney(null)).toBe("—");
    expect(formatMoney("abc")).toBe("—");
    expect(formatMoney(25, { currency: "USD" })).toBe("$25.00");
    expect(formatMoney(25, { currency: "XYZ" })).toBe("XYZ 25.00");
    expect(formatMoney(897.5, { decimals: 0 })).toBe("₦898");
  });

  it("compacts large amounts", () => {
    expect(formatMoney(1_260_000, { compact: true })).toBe("₦1.3M");
    expect(formatMoney(2_000_000_000, { compact: true })).toBe("₦2B");
    expect(formatMoney(950, { compact: true })).toBe("₦950");
    expect(formatMoney(-45_000, { compact: true })).toBe("-₦45K");
    expect(formatShortCurrency(1_500)).toBe("₦1.5K");
  });

  it("formats litres, decimals and percentages", () => {
    expect(formatLitres(33000)).toBe("33,000 L");
    expect(formatLitres("1234.50")).toBe("1,234.5 L");
    expect(formatLitres(undefined)).toBe("—");
    expect(formatDecimal(1234567.891, 1)).toBe("1,234,567.9");
    expect(formatPercent(12.345)).toBe("12.3%");
  });

  it("formats dates in the tenant time zone, the same on any runtime", () => {
    const at = new Date("2026-12-22T23:30:00Z"); // 00:30 on the 23rd in Lagos
    expect(formatDate(at)).toBe("23 Dec 2026");
    expect(formatDate(at, "UTC")).toBe("22 Dec 2026");
    expect(formatTime(at)).toBe("12:30am");
    expect(formatDateTime(at)).toBe("23 Dec 2026, 12:30am");
    expect(formatDate("2026-02-03")).toBe("3 Feb 2026");
    expect(formatDate("garbage")).toBe("—");
    expect(formatDate(null)).toBe("—");
  });

  it("lib/utils date helpers use the tenant zone, not the runtime's", () => {
    const at = new Date("2026-12-22T23:30:00Z");
    expect(formatHumanReadableDate(at)).toBe("Dec 23rd 2026 12:30am");
    expect(formatHumanReadableDate(at, "UTC")).toBe("Dec 22nd 2026 11:30pm");
    expect(formatTimeOnly("2026-12-22T13:05:00Z")).toBe("2:05pm");
    expect(formatTimeOnly("2026-12-22T00:00:00Z")).toBeNull();
  });
});
