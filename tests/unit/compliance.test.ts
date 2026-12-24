import { describe, expect, it } from "vitest";
import { alertStage, businessToday, daysLeft, docStatus } from "@/lib/fleet/compliance";

const d = (s: string) => new Date(`${s}T00:00:00Z`);

describe("FLT-007 document expiry rules", () => {
  it("is valid through its expiry date", () => {
    const today = d("2026-12-22");
    expect(docStatus(d("2026-12-22"), today)).toBe("expiring");
    expect(docStatus(d("2026-12-21"), today)).toBe("expired");
    expect(docStatus(d("2027-01-21"), today)).toBe("expiring"); // 30 days
    expect(docStatus(d("2027-01-22"), today)).toBe("valid");
    expect(daysLeft(d("2026-12-29"), today)).toBe(7);
  });

  it("alerts at 30, 14 and 7 days, and once expired", () => {
    expect([31, 30, 15, 14, 8, 7, 0, -1].map(alertStage)).toEqual([null, 30, 30, 14, 14, 7, 7, 0]);
  });

  it("takes today in the operating time zone (Lagos is UTC+1)", () => {
    expect(businessToday(new Date("2026-12-22T23:30:00Z")).toISOString()).toBe("2026-12-23T00:00:00.000Z");
  });
});
