import { describe, expect, it, vi } from "vitest";

let actor: { kind: "tenant"; tenantId: string; userId: string; isOwner: boolean; permissions: Set<string> } | null = null;
vi.mock("@/lib/auth/guards", async (orig) => ({
  ...(await orig<typeof import("@/lib/auth/guards")>()),
  requireTenantActor: vi.fn(async () => actor),
}));

import { GET as kpiRoute } from "@/app/api/tenant/kpis/route";
import { runWithContext } from "@/lib/db/tenant-context";
import { productRows, projectStationDay, rebuildKpis } from "@/lib/read-models/kpi";
import { asPlatform, makeTenant, prisma, uniq } from "./helpers";

const summary = (pms: number, ago: number, tendered: number) => ({
  tanks: [
    { tankId: "t1", name: "T1", product: "PMS", litresSold: pms, closingLitres: 0, endOfDayClosed: true, needsClosing: false, meterLitres: pms, dipMinusMeter: -12.5 },
    { tankId: "t2", name: "T2", product: "AGO", litresSold: ago, closingLitres: 0, endOfDayClosed: true, needsClosing: false, meterLitres: ago, dipMinusMeter: 3 },
  ],
  sales: { count: 2, litres: pms + ago, amount: pms * 950 + ago * 1200, byProduct: { PMS: { litres: pms, amount: pms * 950 }, AGO: { litres: ago, amount: ago * 1200 } } },
  payments: { pos: 0, transfer: 0, credit: 0, pending: 0, rejected: 0 },
  pendingSales: 0,
  expectedCash: pms * 950 + ago * 1200,
  meters: { openShifts: [] },
  tenders: { count: 1, total: tendered, byMethod: {}, shortOver: tendered - (pms * 950 + ago * 1200) },
  computedAt: "2026-12-20T20:00:00Z",
});

async function setup() {
  const t = await makeTenant("KPI Fuels");
  return asPlatform(async () => {
    const org = await prisma.organization.create({ data: { tenantId: t.id, name: "HQ", slug: uniq("o") } });
    const mk = (name: string) => prisma.station.create({ data: { tenantId: t.id, organizationId: org.id, code: uniq("S"), name } });
    return { t, a: await mk("Main Road"), b: await mk("Ring Road") };
  });
}

describe("DM-008 KPI read models", () => {
  it("product rows come from the day summary", () => {
    expect(productRows(summary(1000, 200, 0) as never)).toEqual([
      { productType: "PMS", litresSold: 1000, salesAmount: 950000, dipMinusMeter: -12.5 },
      { productType: "AGO", litresSold: 200, salesAmount: 240000, dipMinusMeter: 3 },
    ]);
  });

  it("projects reported days, drops returned ones, and a rebuild gives the same rows", async () => {
    const { t, a, b } = await setup();
    const date = new Date("2026-12-20T00:00:00Z");
    await asPlatform(async () => {
      const da = await prisma.stationDay.create({ data: { tenantId: t.id, stationId: a.id, businessDate: date, status: "APPROVED", summary: summary(1000, 200, 1189000) } });
      const db = await prisma.stationDay.create({ data: { tenantId: t.id, stationId: b.id, businessDate: date, status: "SUBMITTED", summary: summary(500, 0, 475000) } });
      await prisma.stationDay.create({ data: { tenantId: t.id, stationId: b.id, businessDate: new Date("2026-12-21T00:00:00Z"), status: "OPEN" } });
      await projectStationDay(da.id);
      await projectStationDay(db.id);

      const rows = await prisma.kpiStationDay.findMany({ where: { tenantId: t.id }, orderBy: [{ stationId: "asc" }, { productType: "asc" }] });
      expect(rows.filter((r) => r.stationId === a.id).map((r) => [r.productType, Number(r.litresSold)])).toEqual([["AGO", 200], ["PMS", 1000]]);
      const day = await prisma.kpiTenantDay.findUniqueOrThrow({ where: { tenantId_businessDate: { tenantId: t.id, businessDate: date } } });
      expect({ litres: Number(day.litresSold), shortOver: Number(day.shortOver), reporting: day.stationsReporting, approved: day.stationsApproved })
        .toEqual({ litres: 1700, shortOver: -1000, reporting: 2, approved: 1 });

      // Sent back: no longer counted.
      await prisma.stationDay.update({ where: { id: db.id }, data: { status: "RETURNED" } });
      await projectStationDay(db.id);
      expect(await prisma.kpiStationDay.count({ where: { stationId: b.id } })).toBe(0);
      const after = await prisma.kpiTenantDay.findUniqueOrThrow({ where: { tenantId_businessDate: { tenantId: t.id, businessDate: date } } });
      expect([Number(after.litresSold), after.stationsReporting]).toEqual([1200, 1]);

      // Rebuild from source: same result, and the open day adds nothing.
      const snapshot = async () => (await prisma.kpiStationDay.findMany({ where: { tenantId: t.id }, select: { stationId: true, productType: true, litresSold: true, salesAmount: true }, orderBy: [{ stationId: "asc" }, { productType: "asc" }] })).map((r) => ({ ...r, litresSold: Number(r.litresSold), salesAmount: Number(r.salesAmount) }));
      const before = await snapshot();
      expect((await rebuildKpis({ tenantId: t.id })).days).toBe(3);
      expect(await snapshot()).toEqual(before);
      expect(await prisma.kpiTenantDay.count({ where: { tenantId: t.id } })).toBe(1);
    });

    actor = { kind: "tenant", tenantId: t.id, userId: "u1", isOwner: true, permissions: new Set() };
    await runWithContext({ mode: "tenant-admin", tenantId: t.id }, async () => {
      const res = await kpiRoute(new Request("http://opstrack.test/api/tenant/kpis?from=2026-12-01&to=2026-12-31"));
      const body = await res.json();
      expect(body.data.days).toHaveLength(1);
      expect(body.data.stations.map((r: { productType: string }) => r.productType)).toEqual(["AGO", "PMS"]);
      expect((await kpiRoute(new Request("http://opstrack.test/api/tenant/kpis?from=2024-01-01&to=2026-12-31"))).status).toBe(400);
    });
  });
});
