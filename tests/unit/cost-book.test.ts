import { describe, expect, it } from "vitest";
import { aggregateStationPnl, buildCostBook, type StationPnlAllocationInput, type StationPnlSaleInput } from "@/lib/station/pnl";

const rcv = (at: string, qty: number, cost: number, transport = 0, stationId = "s1", productType = "PMS"): StationPnlAllocationInput => ({
  stationId, costPerLiter: cost, litersToDispense: qty, litersReceived: qty, transportationCost: transport, deliveredAt: at, waybill: { productType },
});
const sale = (at: string, litersSold: number, stationId = "s1", productType = "PMS", pricePerLiter = 1000): StationPnlSaleInput => ({ stationId, productType, litersSold, pricePerLiter, logDate: at });

describe("DM-006 weighted-average cost", () => {
  it("costs sales at the running average of what's in the tank, including transport", () => {
    const a = [rcv("2026-11-01T08:00:00Z", 10_000, 800, 500_000), rcv("2026-11-03T08:00:00Z", 10_000, 900)];
    const s1 = sale("2026-11-02T18:00:00Z", 5_000);
    const s2 = sale("2026-11-04T18:00:00Z", 5_000);
    const book = buildCostBook(a, [s1, s2]);
    expect(book.unitCost(s1)).toBe(850); // 800 + 500,000 / 10,000
    // 5,000 L left at 850 + 10,000 L at 900 → (4,250,000 + 9,000,000) / 15,000
    expect(book.unitCost(s2)).toBeCloseTo(883.33, 2);
    expect(book.uncostedLiters).toBe(0);
  });

  it("restarts the average after the tank runs dry", () => {
    const a = [rcv("2026-11-01T08:00:00Z", 1_000, 800), rcv("2026-11-03T08:00:00Z", 1_000, 950)];
    const drain = sale("2026-11-02T08:00:00Z", 1_200);
    const after = sale("2026-11-04T08:00:00Z", 100);
    const book = buildCostBook(a, [drain, after]);
    expect(book.unitCost(after)).toBe(950);
  });

  it("uses the first delivery for opening stock, then the tenant average, and never guesses from the price", () => {
    const early = sale("2026-10-30T08:00:00Z", 100);
    const elsewhere = sale("2026-11-05T08:00:00Z", 100, "s2");
    const unknown = sale("2026-11-05T08:00:00Z", 40, "s1", "DPK");
    const book = buildCostBook([rcv("2026-11-01T08:00:00Z", 1_000, 800)], [early, elsewhere, unknown]);
    expect(book.unitCost(early)).toBe(800);
    expect(book.unitCost(elsewhere)).toBe(800);
    expect(book.unitCost(unknown)).toBeNull();
    expect(book.uncostedLiters).toBe(40);
  });

  it("the override applies one fixed cost", () => {
    const s = sale("2026-11-02T08:00:00Z", 10);
    expect(buildCostBook([rcv("2026-11-01T08:00:00Z", 1_000, 800)], [s], { useBenchmarkCost: true, benchmarkCost: 950 }).unitCost(s)).toBe(950);
  });

  it("P&L totals report uncosted litres instead of inventing a cost", () => {
    const t = aggregateStationPnl([sale("2026-11-02T08:00:00Z", 100)], [], []);
    expect(t.totalFuelCost).toBe(0);
    expect(t.uncostedLiters).toBe(100);
  });
});
