import { describe, expect, it } from "vitest";
import { syncStationDay } from "@/lib/ledger/station-day";
import { trialBalance } from "@/lib/ledger/post";
import { asPlatform, makeTenant, prisma, uniq } from "./helpers";

const DAY = new Date("2026-12-20T00:00:00Z");
const summary = (litres: number, amount: number, tenders: Record<string, number>) => ({
  tanks: [], pendingSales: 0, expectedCash: 0, payments: { pos: 0, transfer: 0, credit: 0, pending: 0, rejected: 0 },
  meters: { openShifts: [] }, computedAt: DAY.toISOString(),
  sales: { count: 1, litres, amount, byProduct: { PMS: { litres, amount } } },
  tenders: { count: 2, total: Object.values(tenders).reduce((a, b) => a + b, 0), byMethod: tenders, shortOver: Object.values(tenders).reduce((a, b) => a + b, 0) - amount },
});

describe("DM-003 station day → ledger", () => {
  it("posts sales, tenders, the shortage and COGS at landed cost; reopen reverses; re-approval posts once", async () => {
    const t = await makeTenant("Ledger Fuels");
    await asPlatform(async () => {
      const org = await prisma.organization.create({ data: { tenantId: t.id, name: "HQ", slug: uniq("o") } });
      const st = await prisma.station.create({ data: { tenantId: t.id, organizationId: org.id, code: uniq("S"), name: "Bauchi Rd" } });
      const user = await prisma.tenantUser.create({ data: { tenantId: t.id, email: `${uniq("u")}@example.com`, passwordHash: "x", isOwner: true } as never });
      // 10,000 L received at ₦850 + ₦500,000 transport → ₦900/L landed.
      const wb = await prisma.waybill.create({ data: { tenantId: t.id, number: uniq("WB-"), productType: "PMS", litersLoaded: 10000, truckPlate: "KAN-1", driverName: "Musa", recordedById: user.id } });
      await prisma.waybillAllocation.create({ data: { tenantId: t.id, waybillId: wb.id, stationId: st.id, litersToDispense: 10000, litersReceived: 10000, costPerLiter: 850, transportationCost: 500000, deliveredAt: new Date("2026-12-19T10:00:00Z") } });
      await prisma.salesLog.create({ data: { tenantId: t.id, stationId: st.id, recordedById: user.id, productType: "PMS", litersSold: 100, pricePerLiter: 950, amountPos: 0, amountTransfer: 0, logDate: DAY, status: "APPROVED" } });
      const day = await prisma.stationDay.create({ data: { tenantId: t.id, stationId: st.id, businessDate: DAY, status: "APPROVED", approvedAt: new Date("2026-12-21T08:00:00Z"), approvedById: user.id, summary: summary(100, 95000, { CASH: 90000, POS: 4000 }) } });

      const first = await syncStationDay(day.id);
      expect(first.posted).not.toBeNull();
      // Running again (a retried event) changes nothing.
      expect(await syncStationDay(day.id)).toEqual({ posted: null, reversed: 0 });

      const bal = async () => Object.fromEntries((await trialBalance(t.id)).rows.map((r) => [r.code, Number(r.balance)]));
      const b1 = await bal();
      expect(b1).toMatchObject({ "1000": 90000, "1150": 4000, "1210": 1000, "4000": 95000, "5000": 90000, "1300": -90000 });

      // Reopened: everything comes back off.
      await prisma.stationDay.update({ where: { id: day.id }, data: { status: "REOPENED" } });
      expect(await syncStationDay(day.id)).toMatchObject({ posted: null, reversed: 1 });
      expect(Object.values(await bal()).every((v) => v === 0)).toBe(true);

      // Approved again with corrected tenders: one new journal, balanced, no shortage.
      await prisma.stationDay.update({ where: { id: day.id }, data: { status: "APPROVED", approvedAt: new Date("2026-12-21T12:00:00Z"), summary: summary(100, 95000, { CASH: 91000, POS: 4000 }) } });
      expect((await syncStationDay(day.id)).posted).not.toBeNull();
      const b3 = await bal();
      expect(b3).toMatchObject({ "1000": 91000, "1150": 4000, "4000": 95000, "5000": 90000 });
      expect(b3["1210"] ?? 0).toBe(0);
      const tb = await trialBalance(t.id);
      expect(tb.debit).toBe(tb.credit);
      expect(await prisma.journal.count({ where: { tenantId: t.id, sourceId: day.id, status: "POSTED", reversalOfId: null } })).toBe(1);
    });
  });
});
