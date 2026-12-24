import { describe, expect, it } from "vitest";
import { resolveReportRange, todayIn, zonedRangeBounds } from "@/lib/reports/date-range";

describe("PERF-001 report date range", () => {
  it("defaults to the last 31 days ending today", () => {
    const r = resolveReportRange({}, "2026-12-22");
    expect([r.from, r.to, r.clamped]).toEqual(["2026-11-22", "2026-12-22", false]);
    expect(r.fromDate.toISOString()).toBe("2026-11-22T00:00:00.000Z");
    expect(r.toExclusive.toISOString()).toBe("2026-12-23T00:00:00.000Z");
  });

  it("uses valid params, swaps a reversed range and ignores junk", () => {
    expect(resolveReportRange({ from: "2026-12-01", to: "2026-12-10" }, "2026-12-22")).toMatchObject({ from: "2026-12-01", to: "2026-12-10" });
    expect(resolveReportRange({ from: "2026-12-10", to: "2026-12-01" }, "2026-12-22")).toMatchObject({ from: "2026-12-01", to: "2026-12-10" });
    expect(resolveReportRange({ from: "2026-02-30", to: "nope" }, "2026-12-22")).toMatchObject({ from: "2026-11-22", to: "2026-12-22" });
    expect(resolveReportRange({ from: ["2026-12-05", "x"] }, "2026-12-22")).toMatchObject({ from: "2026-12-05", to: "2026-12-22" });
  });

  it("clamps very long ranges to the maximum", () => {
    const r = resolveReportRange({ from: "2020-01-01", to: "2026-12-22" }, "2026-12-22");
    expect(r).toMatchObject({ from: "2025-12-22", to: "2026-12-22", clamped: true });
  });
});


describe("PERF-001 zoned bounds for timestamp columns", () => {
  it("turns Lagos calendar days into UTC instants", () => {
    const b = zonedRangeBounds({ from: "2026-12-01", to: "2026-12-10" }, "Africa/Lagos");
    expect(b.start.toISOString()).toBe("2026-11-30T23:00:00.000Z");
    expect(b.endExclusive.toISOString()).toBe("2026-12-10T23:00:00.000Z");
  });

  it("knows today in a zone and survives a bad zone", () => {
    const late = new Date("2026-12-22T23:30:00Z");
    expect(todayIn("Africa/Lagos", late)).toBe("2026-12-23");
    expect(todayIn("UTC", late)).toBe("2026-12-22");
    expect(todayIn("Not/AZone", late)).toBe("2026-12-22");
  });
});
