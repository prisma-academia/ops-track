import { describe, expect, it } from "vitest";
import { commandOverview } from "@/lib/command/overview";
import { projectStationDay } from "@/lib/read-models/kpi";
import { asPlatform, makeTenant, prisma, uniq } from "./helpers";

const day = (iso: string) => new Date(`${iso}T00:00:00Z`);
const summary = (litres: number, short: number) => ({
  tanks: [], sales: { count: 1, litres, amount: litres * 1000, byProduct: { PMS: { litres, amount: litres * 1000 } } },
  payments: {}, pendingSales: 0, expectedCash: litres * 1000, meters: { openShifts: [] },
  tenders: { count: 1, total: litres * 1000 + short, byMethod: {}, shortOver: short }, computedAt: "x",
});

describe("CMD-001 command center", () => {
  it("compares yesterday with the 7-day average and flags a cash short beyond tolerance", async () => {
    const t = await makeTenant("Command Fuels");
    const now = new Date("2026-12-22T09:00:00Z"); // Lagos: 22 Dec, so yesterday = 21 Dec
    await asPlatform(async () => {
      const org = await prisma.organization.create({ data: { tenantId: t.id, name: "HQ", slug: uniq("o") } });
      const [a] = await Promise.all(["Main Road", "Ring Road"].map((name) => prisma.station.create({ data: { tenantId: t.id, organizationId: org.id, code: uniq("S"), name } })));
      for (let i = 1; i <= 7; i++) {
        const d = await prisma.stationDay.create({ data: { tenantId: t.id, stationId: a.id, businessDate: day(`2026-12-${String(21 - i).padStart(2, "0")}`), status: "APPROVED", summary: summary(1000, 0) } });
        await projectStationDay(d.id);
      }
      const y = await prisma.stationDay.create({ data: { tenantId: t.id, stationId: a.id, businessDate: day("2026-12-21"), status: "SUBMITTED", summary: summary(1500, -5000) } });
      await projectStationDay(y.id);

      const o = await commandOverview({ tenantId: t.id, userId: "u1", orgId: null, modules: ["STATION"] }, now);
      expect(o.yesterday).toBe("2026-12-21");
      const k = Object.fromEntries(o.kpis.map((x) => [x.key, x]));
      expect([k.litres.value, k.litres.baseline]).toEqual([1500, 1000]);
      expect(k.shortOver).toMatchObject({ label: "Cash short", value: 5000, tone: "critical" });
      expect(k.reporting).toMatchObject({ value: 1, baseline: 2, tone: "warning" });
      expect(o.approvals.stationDays).toBe(1);
      expect(o.trips).toBeNull();
    });
  });

  it("says there is no data rather than showing zeros", async () => {
    const t = await makeTenant("Empty Fuels");
    await asPlatform(async () => {
      const o = await commandOverview({ tenantId: t.id, userId: "u1", orgId: null, modules: ["STATION", "FLEET"] }, new Date("2026-12-22T09:00:00Z"));
      expect(o.hasData).toBe(false);
      expect(o.trips).toMatchObject({ inTransit: 0, completedYesterday: 0, openIncidents: 0 });
    });
  });
});
