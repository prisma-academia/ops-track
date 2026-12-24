import { describe, expect, it } from "vitest";
import { DEFAULT_POLICY } from "@/lib/tenant/policy";
import { tankVariances, wantedExceptions } from "@/lib/station/variance";
import type { DaySummary } from "@/lib/station/day";

function summary(dip: number, meter: number, sales: number, tenders: number): DaySummary {
  return {
    tanks: [{ tankId: "t1", name: "PMS-1", product: "PMS", litresSold: dip, closingLitres: 13780, endOfDayClosed: true, needsClosing: false, meterLitres: meter, dipMinusMeter: dip - meter }],
    sales: { count: 1, litres: dip, amount: sales, byProduct: {} },
    payments: { pos: 0, transfer: 0, credit: 0, pending: 0, rejected: 0 },
    pendingSales: 0,
    expectedCash: sales,
    meters: { litres: meter, openShifts: [], byTank: { t1: meter } },
    tenders: { count: 3, total: tenders, byMethod: {}, shortOver: tenders - sales },
    computedAt: "",
  };
}

describe("STN-005 variance (US-3.3 scenarios)", () => {
  it("20 L on 4,200 L (0.48%) is within the 0.5% PMS tolerance: nothing raised", () => {
    const s = summary(4220, 4200, 4_410_000, 4_410_000);
    expect(tankVariances(s, DEFAULT_POLICY)[0]).toMatchObject({ diffLitres: 20, pct: 0.48, over: false });
    expect(wantedExceptions("d1", "2027-01-14", s, DEFAULT_POLICY, null)).toEqual([]);
  });

  it("cash short ₦60,000 beyond tolerance raises a cash exception with the station's explanation", () => {
    const s = summary(4220, 4200, 4_410_000, 4_350_000);
    const [x] = wantedExceptions("d1", "2027-01-14", s, DEFAULT_POLICY, "Attendant shortage, recovering from salary");
    expect(x).toMatchObject({ key: "day:d1:cash", category: "CASH_DISCREPANCY", title: "Tenders short by ₦60,000 on 2027-01-14" });
    expect(x.description).toContain("Attendant shortage");
  });

  it("a dip/meter gap beyond tolerance raises an inventory exception per tank", () => {
    const [x] = wantedExceptions("d1", "2027-01-14", summary(4300, 4200, 1, 1), DEFAULT_POLICY, null);
    expect(x).toMatchObject({ key: "day:d1:tank:t1:dip-meter", category: "INVENTORY_VARIANCE" });
    expect(x.description).toContain("2.38%");
  });
});
