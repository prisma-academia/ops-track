import { describe, expect, it } from "vitest";
import { crossTenantCheck, tankNegativeStock, tankOverCapacity, transportOverDespatched } from "@/lib/integrity/checks";
import { runIntegrity } from "@/lib/integrity/run";
import { TENANT_REFS } from "@/lib/integrity/tenant-refs.generated";
import { asPlatform, makeTenant, prisma, uniq } from "./helpers";

const ref = (model: string, column: string) => {
  const r = TENANT_REFS.find((x) => x.model === model && x.column === column);
  if (!r) throw new Error(`no ref ${model}.${column}`);
  return r;
};
const CHECKS = [crossTenantCheck(ref("Station", "organizationId")), tankNegativeStock, tankOverCapacity, transportOverDespatched];
const finding = (rule: string, subjectId: string) =>
  asPlatform(() => prisma.integrityFinding.findFirst({ where: { rule, subjectId } }));

describe("DM-011 integrity job", () => {
  it("records findings, keeps them while they last, and resolves them when fixed", async () => {
    const a = await makeTenant("Integrity A");
    const b = await makeTenant("Integrity B");
    const { station, orgA, low, full, ok, trip } = await asPlatform(async () => {
      const orgA = await prisma.organization.create({ data: { tenantId: a.id, name: "HQ", slug: uniq("o") } });
      const orgB = await prisma.organization.create({ data: { tenantId: b.id, name: "HQ", slug: uniq("o") } });
      // Tenant A's station pointing at tenant B's organisation.
      const station = await prisma.station.create({ data: { tenantId: a.id, organizationId: orgB.id, code: uniq("S"), name: "Crossed" } });
      const tank = (name: string, capacity: number, currentLiters: number) =>
        prisma.tank.create({ data: { tenantId: a.id, stationId: station.id, name, productType: "PMS", capacity, currentLiters } });
      const low = await tank("Low", 10_000, -5);
      const full = await tank("Full", 1_000, 1_200);
      const ok = await tank("Ok", 1_000, 400);
      const trip = await prisma.transport.create({ data: { tenantId: a.id, destination: "Kano", ratePerLiter: 5, litersCarried: 33_000 } });
      await prisma.delivery.createMany({
        data: [
          { tenantId: a.id, transportId: trip.id, litersDespatched: 20_000, amountPerLiter: 700 },
          { tenantId: a.id, transportId: trip.id, litersDespatched: 15_000, litersReturned: 500, amountPerLiter: 700 },
        ],
      });
      return { station, orgA, low, full, ok, trip };
    });

    const t1 = new Date("2026-12-20T02:30:00Z");
    const first = await asPlatform(() => runIntegrity(t1, CHECKS));
    expect(first.failed).toEqual([]);
    expect(first.newCriticalRules).toEqual(expect.arrayContaining(["cross_tenant:Station.organizationId", "tank_negative_stock"]));

    const crossed = await finding("cross_tenant:Station.organizationId", station.id);
    expect(crossed).toMatchObject({ severity: "critical", tenantId: a.id, subjectType: "Station", resolvedAt: null });
    expect(await finding("tank_negative_stock", low.id)).toMatchObject({ severity: "critical", resolvedAt: null });
    expect(await finding("tank_over_capacity", full.id)).toMatchObject({ severity: "warning", resolvedAt: null });
    expect(await finding("tank_over_capacity", ok.id)).toBeNull();
    expect((await finding("transport_over_despatched", trip.id))?.detail).toMatchObject({ litersCarried: 33_000, committed: 34_500 });

    // Fix two of them; the rest stay open and keep their first-seen time.
    await asPlatform(async () => {
      await prisma.station.update({ where: { id: station.id }, data: { organizationId: orgA.id } });
      await prisma.tank.update({ where: { id: low.id }, data: { currentLiters: 10 } });
    });
    const t2 = new Date("2026-12-21T02:30:00Z");
    const second = await asPlatform(() => runIntegrity(t2, CHECKS));
    expect(second.resolved).toBeGreaterThanOrEqual(2);
    expect(second.newCriticalRules).toEqual([]);
    expect((await finding("cross_tenant:Station.organizationId", station.id))?.resolvedAt).toEqual(t2);
    expect((await finding("tank_negative_stock", low.id))?.resolvedAt).toEqual(t2);
    expect(await finding("tank_over_capacity", full.id)).toMatchObject({ resolvedAt: null, firstSeenAt: t1, lastSeenAt: t2 });

    // It comes back: the same row re-opens and counts as new again.
    await asPlatform(() => prisma.tank.update({ where: { id: low.id }, data: { currentLiters: -1 } }));
    const third = await asPlatform(() => runIntegrity(new Date("2026-12-22T02:30:00Z"), CHECKS));
    expect(third.newCriticalRules).toContain("tank_negative_stock");
    expect(await finding("tank_negative_stock", low.id)).toMatchObject({ resolvedAt: null, firstSeenAt: t1 });
    await asPlatform(() => prisma.tank.update({ where: { id: low.id }, data: { currentLiters: 10 } }));
  });

  it("lists only relations where both sides carry a tenant", () => {
    expect(TENANT_REFS.length).toBeGreaterThan(50);
    expect(TENANT_REFS.some((r) => r.parentModel === "Tenant")).toBe(false);
    expect(ref("Delivery", "transportId").parentModel).toBe("Transport");
  });
});
