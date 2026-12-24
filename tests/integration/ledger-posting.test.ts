import { describe, expect, it } from "vitest";
import { runWithContext } from "@/lib/db/tenant-context";
import { DEFAULT_CHART } from "@/lib/ledger/chart";
import { ensureChart, postEvent } from "@/lib/ledger/events";
import { trialBalance } from "@/lib/ledger/post";
import { stationDaySales, tripSettled } from "@/lib/ledger/posting-rules";
import { makeTenant, prisma } from "./helpers";

describe("DM-003 chart seed + posting", () => {
  it("seeds the chart once, keeps renames, and posts rule output", async () => {
    const t = await makeTenant("Posting Fuels");
    await runWithContext({ mode: "tenant-admin", tenantId: t.id }, async () => {
      const first = await prisma.$transaction((tx) => ensureChart(tx, t.id));
      expect(first.size).toBe(DEFAULT_CHART.length);
      await prisma.ledgerAccount.update({ where: { tenantId_code: { tenantId: t.id, code: "1000" } }, data: { name: "Till cash" } });
      const again = await prisma.$transaction((tx) => ensureChart(tx, t.id));
      expect(again.get("1000")).toBe(first.get("1000"));
      expect((await prisma.ledgerAccount.findUniqueOrThrow({ where: { tenantId_code: { tenantId: t.id, code: "1000" } } })).name).toBe("Till cash");
      expect(await prisma.ledgerAccount.count({ where: { tenantId: t.id, isSystem: true } })).toBe(DEFAULT_CHART.length);

      const day = stationDaySales({ stationId: "st-1", products: [{ productCode: "PMS", litres: 1000, revenue: "897500", cost: "820000" }], tenders: { cash: "400000", pos: "300000", transfer: "197000" } });
      const j = (await postEvent(day, { tenantId: t.id, businessDate: "2026-12-20", idempotencyKey: "station-day:st-1:2026-12-20", sourceId: "day-1" }))!;
      expect(j.sourceType).toBe("StationDay");
      expect((await postEvent(day, { tenantId: t.id, businessDate: "2026-12-20", idempotencyKey: "station-day:st-1:2026-12-20" }))!.id).toBe(j.id);

      await postEvent(tripSettled({ tripId: "trip-1", transporterId: "tr-1", gross: 300000, deductions: [{ cause: "shortage", amount: 45000 }] }), { tenantId: t.id, businessDate: "2026-12-21", idempotencyKey: "settlement:trip-1" });

      const tb = await trialBalance(t.id);
      expect(tb.debit).toBe(tb.credit);
      const bal = (code: string) => tb.rows.find((r) => r.code === code)?.balance;
      expect(bal("1210")).toBe("500.00");
      expect(bal("4000")).toBe("897500.00");
      expect(bal("1300")).toBe("-820000.00");
      expect(bal("2010")).toBe("255000.00");
      expect(bal("5100")).toBe("300000.00");
      expect(bal("5200")).toBe("-45000.00");
    });
  });
});
