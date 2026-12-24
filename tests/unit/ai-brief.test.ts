import { describe, expect, it } from "vitest";
import { ungroundedNumbers } from "@/lib/ai/brief/grounding";
import { previousLocalDate, zonedMidnight, money, litres, pct } from "@/lib/ai/brief/facts";
import { templateBrief } from "@/lib/ai/brief/template";
import { costMicros } from "@/lib/ai/models";
import type { BriefFacts } from "@/lib/ai/brief/facts";

const facts: BriefFacts = {
  tenantName: "Acme",
  forDate: "2026-12-21",
  station: {
    revenue: money(1_234_500),
    litres: litres(1300),
    salesEntries: 2,
    vsSevenDayAverage: pct(-12.4),
    byStation: [{ station: "Main", revenue: money(1_234_500), litres: litres(1300) }],
    byProduct: [{ product: "PMS", litres: litres(1300), revenue: money(1_234_500) }],
    lowStock: [{ station: "Main", product: "PMS", percentFull: pct(15), litres: litres(1500), daysOfCover: { value: 2.3, display: "2.3" } }],
    pendingSalesApprovals: 3,
    expenses: money(0),
    pendingExpenseApprovals: 0,
  },
  fleet: null,
  hasActivity: true,
};

describe("AX-1 grounding", () => {
  it("accepts numbers copied from facts, with or without thousands separators", () => {
    const n = { headline: "Sales were ₦1,234,500 from 1,300 L (-12% vs the 7-day average).", highlights: [], watchouts: ["Main PMS at 15% (2.3 days of cover)", "3 sales await approval"], actions: [] };
    expect(ungroundedNumbers(n, facts)).toEqual([]);
  });
  it("flags any number the model made up or calculated", () => {
    const n = { headline: "Sales were ₦1,300,000.", highlights: ["Average ₦650 per litre"], watchouts: [], actions: [] };
    expect(ungroundedNumbers(n, facts)).toEqual(["1300000", "650"]);
  });
});

describe("AX-1 template brief", () => {
  it("states revenue, low stock and approvals from facts only", () => {
    const b = templateBrief(facts);
    expect(b.headline).toContain("₦1,234,500");
    expect(b.watchouts.join(" ")).toContain("15%");
    expect(b.watchouts.join(" ")).toContain("3 sales entries");
    expect(ungroundedNumbers(b, facts)).toEqual([]);
  });
});

describe("AX-1 business dates (Africa/Lagos)", () => {
  it("local midnight is 23:00 UTC the day before", () => {
    expect(zonedMidnight("2026-12-21", "Africa/Lagos").toISOString()).toBe("2026-12-20T23:00:00.000Z");
  });
  it("yesterday is computed in local time", () => {
    expect(previousLocalDate(new Date("2026-12-21T23:30:00Z"), "Africa/Lagos")).toBe("2026-12-21");
    expect(previousLocalDate(new Date("2026-12-21T22:30:00Z"), "Africa/Lagos")).toBe("2026-12-20");
  });
});

describe("AI-001 metering", () => {
  it("prices tokens in micro-USD", () => {
    expect(costMicros("claude-opus-5-5", { input: 1000, output: 200, cacheRead: 0, cacheWrite: 0 })).toBe(BigInt(8000));
    expect(costMicros("unknown-model", { input: 1000, output: 0, cacheRead: 0, cacheWrite: 0 })).toBe(BigInt(4000));
  });
});
