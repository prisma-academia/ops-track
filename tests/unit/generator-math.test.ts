import { describe, expect, it } from "vitest";
import { generatorMonthFigures, monthDays, runHours } from "@/lib/station/generator-math";

// STN-013: written, not run (the owner asked to skip testing for now).
const h = (iso: string) => new Date(iso);

describe("runHours", () => {
  it("uses the meter when both readings are there", () => {
    expect(runHours({ startedAt: h("2026-12-01T08:00:00Z"), endedAt: h("2026-12-01T12:00:00Z"), hourMeterStart: 100, hourMeterEnd: 103.8, maxHours: 72 })).toEqual({ hours: 3.8, fromMeter: true });
  });
  it("falls back to the clock", () => {
    expect(runHours({ startedAt: h("2026-12-01T08:00:00Z"), endedAt: h("2026-12-01T09:30:00Z"), hourMeterStart: 100, hourMeterEnd: null, maxHours: 72 })).toEqual({ hours: 1.5, fromMeter: false });
  });
  it("refuses a meter that ran faster than the clock, a stop before the start and a very long run", () => {
    expect(() => runHours({ startedAt: h("2026-12-01T08:00:00Z"), endedAt: h("2026-12-01T09:00:00Z"), hourMeterStart: 100, hourMeterEnd: 105, maxHours: 72 })).toThrow();
    expect(() => runHours({ startedAt: h("2026-12-01T09:00:00Z"), endedAt: h("2026-12-01T08:00:00Z"), hourMeterStart: null, hourMeterEnd: null, maxHours: 72 })).toThrow();
    expect(() => runHours({ startedAt: h("2026-12-01T08:00:00Z"), endedAt: h("2026-12-05T08:00:00Z"), hourMeterStart: null, hourMeterEnd: null, maxHours: 72 })).toThrow();
  });
});

describe("monthDays", () => {
  it("knows month lengths and December", () => {
    expect(monthDays("2026-02")).toEqual({ first: "2026-02-01", last: "2026-02-28" });
    expect(monthDays("2026-12")).toEqual({ first: "2026-12-01", last: "2026-12-31" });
    expect(() => monthDays("2026-13")).toThrow();
  });
});

describe("generatorMonthFigures", () => {
  const gen = { id: "g1", name: "Main", status: "ACTIVE" as const, expectedLitresPerHour: 5 };
  const run = (start: string, hours: number, reason = "GRID_OUTAGE") => ({ generatorId: "g1", kind: "RUN" as const, startedAt: h(start), endedAt: h(start), hours, reason, litres: null, amount: null });
  const refuel = (litres: number, amount: number | null) => ({ generatorId: "g1", kind: "REFUEL" as const, startedAt: h("2026-12-02T10:00:00Z"), endedAt: null, hours: null, reason: null, litres, amount });

  it("adds up hours, fuel, cost and cost per litre sold, and flags a heavy burn", () => {
    const f = generatorMonthFigures({ generators: [gen], logs: [run("2026-12-01T18:00:00Z", 4), run("2026-12-02T18:00:00Z", 6, "SCHEDULED"), refuel(70, 70_000)], litresSold: 35_000, timeZone: "Africa/Lagos" });
    const g = f.generators[0];
    expect(g.hours).toBe(10);
    expect(g.outageHours).toBe(4);
    expect(g.litresPerHour).toBe(7);
    expect(g.costPerHour).toBe(7000);
    expect(g.flags.some((x) => x.startsWith("Burning 40%"))).toBe(true);
    expect(f.totals.outageDays).toBe(1);
    expect(f.totals.costPerLitreSold).toBe(2);
  });

  it("flags fuel with no hours and uncosted litres, and hides idle retired generators", () => {
    const f = generatorMonthFigures({ generators: [gen, { id: "g2", name: "Old", status: "RETIRED", expectedLitresPerHour: null }], logs: [refuel(50, null)], litresSold: 0, timeZone: "Africa/Lagos" });
    expect(f.generators.map((g) => g.name)).toEqual(["Main"]);
    expect(f.generators[0].flags).toContain("Fuel put in but no hours logged");
    expect(f.generators[0].uncostedLitres).toBe(50);
    expect(f.totals.costPerLitreSold).toBeNull();
  });
});
