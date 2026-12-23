import { describe, expect, it } from "vitest";
import { postEvent } from "@/lib/ledger/events";
import { expensePaid, stationDaySales, tripSettled } from "@/lib/ledger/posting-rules";
import { profitAndLoss } from "@/lib/ledger/pnl";
import { reverseJournal } from "@/lib/ledger/post";
import type { BusinessDate } from "@/lib/shared/time";
import { asPlatform, makeTenant, uniq } from "./helpers";

const D = (s: string) => s as BusinessDate;

describe("FIN-006 P&L from the ledger", () => {
  it("by station, by trip and consolidated; reversals net out; dates bound the period", async () => {
    const t = await makeTenant("PnL Fuels");
    await asPlatform(async () => {
      const post = (rule: Parameters<typeof postEvent>[0], date: string) => postEvent(rule, { tenantId: t.id, businessDate: date, idempotencyKey: uniq("k-") });
      const day = (stationId: string, revenue: number, cost: number) =>
        stationDaySales({ stationId, products: [{ productCode: "PMS", litres: "100", revenue: String(revenue), cost: String(cost) }], tenders: { cash: String(revenue) } });

      await post(day("st-a", 95000, 90000), "2026-12-05");
      await post(day("st-b", 190000, 180000), "2026-12-06");
      await post(expensePaid({ amount: "2000", paidFrom: "cash", stationId: "st-a" }), "2026-12-07");
      await post(tripSettled({ tripId: "trip-1", transporterId: "tr-1", gross: "396000", deductions: [{ cause: "shortage", amount: "6000" }] }), "2026-12-08");
      // A day posted then reversed (reopened) leaves nothing.
      const wrong = await post(day("st-a", 50000, 40000), "2026-12-09");
      await reverseJournal({ tenantId: t.id, journalId: wrong!.id, reason: "Reopened", businessDate: "2026-12-09" });
      // Outside the period.
      await post(day("st-a", 10000, 9000), "2026-11-30");

      const range = { tenantId: t.id, from: D("2026-12-01"), to: D("2026-12-31") };
      const byStation = await profitAndLoss({ ...range, by: "station" });
      const a = byStation.blocks.find((b) => b.key === "st-a")!;
      expect(a).toMatchObject({ revenue: "95000.00", costOfSales: "90000.00", grossProfit: "5000.00", operatingExpenses: "2000.00", netProfit: "3000.00", grossMarginPct: "5.3" });
      expect(byStation.blocks.find((b) => b.key === "st-b")).toMatchObject({ netProfit: "10000.00" });

      // Trip: ₦396,000 fee less the ₦6,000 shortage recovered from the transporter.
      const byTrip = await profitAndLoss({ ...range, by: "trip" });
      expect(byTrip.blocks.find((b) => b.key === "trip-1")).toMatchObject({ costOfSales: "390000.00", netProfit: "-390000.00" });

      const total = (await profitAndLoss({ ...range, by: "none" })).total;
      expect(total).toMatchObject({ revenue: "285000.00", costOfSales: "660000.00", operatingExpenses: "2000.00", netProfit: "-377000.00" });
      // Filter to one station.
      expect((await profitAndLoss({ ...range, by: "none", stationIds: ["st-b"] })).total).toMatchObject({ revenue: "190000.00", netProfit: "10000.00" });
    });
  });
});
