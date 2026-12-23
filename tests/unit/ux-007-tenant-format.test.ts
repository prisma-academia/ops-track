import { describe, expect, it } from "vitest";
import { formatLongDate, formatterFor } from "@/lib/format";
import { getDefaultFleetSalesDateRange, resolveDeliveryCreatedAtFilter } from "@/lib/fleet/delivery-sales-metrics";
import { zonedDashboardRange } from "@/lib/reports/date-range";
import { formatHumanReadableDateOnly } from "@/lib/utils";

describe("UX-007 tenant formatting and zoned day bounds", () => {
  it("binds the tenant currency and time zone", () => {
    const f = formatterFor({ currency: "USD", timeZone: "UTC" });
    expect(f.money("1234.5")).toBe("$1,234.50");
    expect(f.money(1_300_000, { compact: true })).toBe("$1.3M");
    expect(f.date("2026-12-22T23:30:00Z")).toBe("22 Dec 2026");
    expect(formatterFor().date("2026-12-22T23:30:00Z")).toBe("23 Dec 2026");
  });

  it("prints the long date in the zone", () => {
    expect(formatLongDate("2026-12-22T23:30:00Z", "Africa/Lagos")).toBe("Wednesday, 23 December 2026");
    expect(formatLongDate("2026-12-22T23:30:00Z", "UTC")).toBe("Tuesday, 22 December 2026");
    expect(formatLongDate("2026-12-25")).toBe("Friday, 25 December 2026");
    expect(formatLongDate(null)).toBe("—");
  });

  it("bounds dashboard filter days in the tenant zone, not the server's", () => {
    const r = zonedDashboardRange({ from: "2026-12-01", to: "2026-12-23" }, "Africa/Lagos");
    expect(r.from.toISOString()).toBe("2026-11-30T23:00:00.000Z");
    expect(r.to.toISOString()).toBe("2026-12-23T22:59:59.999Z");
    const def = zonedDashboardRange({}, "Africa/Lagos", { now: new Date("2026-12-22T23:30:00Z") });
    expect(def.days).toEqual({ from: "2026-11-23", to: "2026-12-23" });
    expect(resolveDeliveryCreatedAtFilter("2026-12-01", undefined, "UTC").gte.toISOString()).toBe("2026-12-01T00:00:00.000Z");
    const d = getDefaultFleetSalesDateRange("Africa/Lagos");
    expect(d.to.getTime()).toBeGreaterThan(d.from.getTime());
  });

  it("shows the Lagos calendar day of an instant, and a stored date as is", () => {
    expect(formatHumanReadableDateOnly("2026-12-22T23:30:00Z")).toBe("Dec 23rd 2026");
    expect(formatHumanReadableDateOnly(new Date("2026-12-22T00:00:00Z"))).toBe("Dec 22nd 2026");
    expect(formatHumanReadableDateOnly("2026-12-22")).toBe("Dec 22nd 2026");
    expect(formatHumanReadableDateOnly("not a date")).toBe("—");
  });
});
