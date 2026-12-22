import { describe, expect, it } from "vitest";
import { computeSettlement, type SettlementInput } from "@/lib/fleet/settlement-formula";
import { computeTransporterFeeDeduction } from "@/lib/fleet/transport-deductions";
import { defaultFleetSettings } from "@/lib/fleet/fleet-settings";

const base = (over: Partial<SettlementInput> = {}): SettlementInput => ({
  litersCarried: 33_000,
  ratePerLiter: 12,
  originToDepotFee: 25_000,
  maintenanceCost: 0,
  destination: "Kano",
  deliveries: [
    { id: "d1", label: "Kano 1", litersDespatched: 20_000, litersReceived: 19_880, amountPerLiter: 820 },
    { id: "d2", label: "Client Kaduna", litersDespatched: 13_000, litersReceived: 13_000, transportRate: 4, amountPerLiter: 820 },
  ],
  lossLogs: [],
  supplierType: "DEPOT",
  order: { pricePerLitre: 760, loadingCostPerLitre: 10 },
  fleet: defaultFleetSettings(),
  ...over,
});

describe("FLT-005 settlement formula", () => {
  it("itemises gross legs and deductions; net = gross − deductions", () => {
    const s = computeSettlement(base());
    expect(s.gross.map((l) => [l.kind, l.amount])).toEqual([
      ["origin_fee", 25_000],
      ["main_leg", 396_000],
      ["onward_drop", 52_000],
    ]);
    // 120 L short at Kano 1, charged at landed cost (760 + 10).
    expect(s.deductions).toEqual([expect.objectContaining({ kind: "shortage", litres: 120, amount: 92_400 })]);
    expect(s.feeNet).toBe(25_000 + 396_000 + 52_000 - 92_400);
  });

  it("goes negative when deductions exceed the fee (the transporter owes)", () => {
    const s = computeSettlement(base({ originToDepotFee: 0, deliveries: [{ id: "d1", label: "Kano 1", litersDespatched: 33_000, litersReceived: 31_000 }], lossLogs: [] }));
    expect(s.feeNet).toBeLessThan(0);
  });

  it("agrees with the existing deduction maths for the same trip", () => {
    for (const over of [
      {},
      { maintenanceCost: 15_000 },
      { supplierType: "LOCAL" as const },
      { lossLogs: [{ id: "l1", lossType: "THEFT", lostQuantity: 500, expensesIncurred: 0, economicImpact: "TRANSPORTER_RECOVERY" as const }] },
      { fleet: { ...defaultFleetSettings(), shortageDeductionBasis: "TRANSPORT_RATE" as const } },
    ]) {
      const i = base(over);
      const s = computeSettlement(i);
      const old = computeTransporterFeeDeduction({
        maintenanceCost: i.maintenanceCost,
        ratePerLiter: i.ratePerLiter,
        deliveries: i.deliveries,
        lossLogs: i.lossLogs,
        supplierType: i.supplierType,
        order: i.order,
        fleet: i.fleet,
        sellingPrice: 820,
      });
      expect(s.deductionsTotal).toBeCloseTo(old.totalDeduction, 2);
    }
  });
});
