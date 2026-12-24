import { describe, expect, it } from "vitest";
import {
  businessDates,
  estimateRows,
  koboToDecimal,
  parseScaleArgs,
  planDay,
  planStation,
  rollUpTenantDay,
  seededRng,
  splitInteger,
  tenantSlug,
  ownerEmail,
} from "@/lib/perf/scale-plan";

const NOW = new Date("2026-12-23T10:00:00Z");
const tanks = { PMS: "tank-pms", AGO: "tank-ago", DPK: "tank-dpk" };

describe("PERF-002 scale plan", () => {
  it("parses a profile with overrides and defaults the end date to yesterday in Lagos", () => {
    const cmd = parseScaleArgs(["--profile", "ci", "--tenants=4", "--confirm", "opstrack_perf"], NOW);
    expect(cmd.mode).toBe("seed");
    expect(cmd.confirm).toBe("opstrack_perf");
    expect(cmd.options).toMatchObject({ tenants: 4, stationsPerTenant: 3, days: 14, tendersPerDay: 10, endDate: "2026-12-22", prefix: "perf-" });
  });

  it("rejects unknown options, bad prefixes and conflicting modes", () => {
    expect(() => parseScaleArgs(["--tenant", "3"], NOW)).toThrow(/Unknown option/);
    expect(() => parseScaleArgs(["--prefix", "Real"], NOW)).toThrow(/prefix/);
    expect(() => parseScaleArgs(["--purge", "--dry-run"], NOW)).toThrow(/Choose one/);
    expect(() => parseScaleArgs(["--days", "0"], NOW)).toThrow(/days/);
  });

  it("names synthetic data on reserved test domains", () => {
    const slug = tenantSlug("perf-", 7);
    expect(slug).toBe("perf-t0007");
    expect(ownerEmail(slug)).toBe("owner@perf-t0007.opstrack.test");
  });

  it("lists business dates oldest first, ending on the end date", () => {
    expect(businessDates("2026-03-01", 3)).toEqual(["2026-02-27", "2026-02-28", "2026-03-01"]);
  });

  it("estimates rows from the options", () => {
    const { options } = parseScaleArgs(["--profile", "year1"], NOW);
    const rows = estimateRows(options);
    expect(rows.stations).toBe(1500);
    expect(rows.tenders).toBe(1500 * 90 * 40);
  });

  it("formats kobo as exact decimals", () => {
    expect(koboToDecimal(123456)).toBe("1234.56");
    expect(koboToDecimal(5)).toBe("0.05");
    expect(koboToDecimal(-250)).toBe("-2.50");
  });

  it("splits an integer exactly", () => {
    const parts = splitInteger(1_000_003, 7, seededRng(1));
    expect(parts).toHaveLength(7);
    expect(parts.reduce((a, b) => a + b, 0)).toBe(1_000_003);
  });

  it("plans the same day the same way for the same seed", () => {
    const { options } = parseScaleArgs(["--profile", "ci"], NOW);
    const station = planStation(options, 1, 1);
    const a = planDay(options, station, tanks, 42, "2026-12-20", 2);
    const b = planDay(options, station, tanks, 42, "2026-12-20", 2);
    expect(a).toEqual(b);
  });

  it("keeps tenders, summary and KPI rows consistent with each other", () => {
    const { options } = parseScaleArgs(["--profile", "dev"], NOW);
    const station = planStation(options, 2, 3);
    const day = planDay(options, station, tanks, 99, "2026-12-21", 1);
    expect(day.tenders).toHaveLength(options.tendersPerDay);
    const tenderedKobo = day.tenders.reduce((a, t) => a + t.amountKobo, 0);
    expect(day.summary.tenders.total).toBeCloseTo(tenderedKobo / 100, 2);
    expect(day.summary.tenders.shortOver).toBeCloseTo(day.summary.tenders.total - day.summary.sales.amount, 2);
    expect(day.kpi.map((k) => k.productType).sort()).toEqual(["AGO", "DPK", "PMS"]);
    expect(day.kpi.reduce((a, k) => a + k.salesAmount, 0)).toBeCloseTo(day.summary.sales.amount, 2);
    for (const t of day.tenders) expect(t.amountKobo).toBeGreaterThanOrEqual(0);
  });

  it("ages days into review, approved and locked", () => {
    const { options } = parseScaleArgs(["--profile", "ci"], NOW);
    const station = planStation(options, 1, 1);
    expect(["SUBMITTED", "UNDER_REVIEW"]).toContain(planDay(options, station, tanks, 1, "2026-12-22", 0).status);
    expect(planDay(options, station, tanks, 1, "2026-12-15", 7).status).toBe("APPROVED");
    expect(planDay(options, station, tanks, 1, "2026-11-01", 51).status).toBe("LOCKED");
  });

  it("rolls station days up into the tenant day", () => {
    const up = rollUpTenantDay([
      { status: "APPROVED", totals: { litres: 10, amount: 100, expectedCash: 40, tendered: 99, shortOver: -1 } },
      { status: "SUBMITTED", totals: { litres: 5, amount: 50, expectedCash: 20, tendered: 50, shortOver: 0 } },
    ]);
    expect(up).toMatchObject({ litresSold: 15, salesAmount: 150, tendered: 149, shortOver: -1, stationsReporting: 2, stationsApproved: 1 });
  });
});
