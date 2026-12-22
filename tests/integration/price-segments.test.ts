import { describe, expect, it, vi } from "vitest";
import { PERMISSIONS, type TenantActor } from "@/lib/auth/permissions";

let actor: TenantActor | null = null;
vi.mock("@/lib/api/csrf-guard", () => ({ requireCsrf: vi.fn(async () => undefined) }));
vi.mock("@/lib/auth/guards", async (orig) => ({
  ...(await orig<typeof import("@/lib/auth/guards")>()),
  requireTenantActor: vi.fn(async () => actor),
}));

import { POST as close } from "@/app/api/tenant/stations/[id]/dipping-sessions/[sessionId]/closings/route";
import { GET as getSession } from "@/app/api/tenant/stations/[id]/dipping-sessions/[sessionId]/route";
import { proposePrices } from "@/lib/pricing/price-service";
import { announceEffectivePrices } from "@/lib/pricing/segments";
import { runWithContext } from "@/lib/db/tenant-context";
import { makeTenant, prisma, uniq } from "./helpers";

type Json = { data?: Record<string, unknown>; error?: { code: string } };

describe("PRC-002 price segments", () => {
  it("prices litres before and after a change correctly, ignores device prices, flags a missed reading", async () => {
    const t = await makeTenant("Segment Fuels");
    await runWithContext({ mode: "tenant-admin", tenantId: t.id }, async () => {
      const org = await prisma.organization.create({ data: { tenantId: t.id, name: "HQ", slug: uniq("o") } });
      const station = await prisma.station.create({ data: { tenantId: t.id, organizationId: org.id, code: uniq("ST-"), name: "Zaria Road" } });
      const tank = await prisma.tank.create({ data: { tenantId: t.id, stationId: station.id, name: "PMS 2", productType: "PMS", capacity: 33000, currentLiters: 20000 } as never });
      const ownerU = await prisma.tenantUser.create({ data: { tenantId: t.id, email: `${uniq("o")}@example.com`, passwordHash: "x", isOwner: true } as never });
      const staffU = await prisma.tenantUser.create({ data: { tenantId: t.id, email: `${uniq("s")}@example.com`, passwordHash: "x", stationPermissions: [PERMISSIONS.TENANT_DIPPINGS_WRITE.key, PERMISSIONS.TENANT_DIPPINGS_READ.key] } as never });
      const owner: TenantActor = { kind: "tenant", userId: ownerU.id, tenantId: t.id, isOwner: true, organizationId: null, activeModules: ["STATION"], permissions: new Set() };
      const staff: TenantActor = { kind: "tenant", userId: staffU.id, tenantId: t.id, isOwner: false, organizationId: null, activeModules: ["STATION"], permissions: new Set(staffU.stationPermissions) };
      const setPrice = (p: number) => proposePrices(owner, { items: [{ stationId: station.id, productType: "PMS", pricePerLiter: p }] });

      await setPrice(900);
      const session = await prisma.dippingSession.create({ data: { tenantId: t.id, stationId: station.id, tankId: tank.id, openingLiters: 20000, pricePerLiter: 900, openedAt: new Date(Date.now() - 3 * 3_600_000) } });
      const ctx = { params: Promise.resolve({ id: station.id, sessionId: session.id }) };
      actor = staff;
      const post = async (body: object) => {
        const res = await close(new Request("http://acme.opstrack.test/x", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }), ctx);
        return { status: res.status, json: (await res.json()) as Json };
      };
      const closingOf = (j: Json) => j.data!.closing as { appliedPrice: string; newPricePerLiter: string | null; id: string };

      // A device can't set the next segment's price any more.
      const r1 = await post({ closingLiters: 19000, reason: "ROUTINE", newPricePerLiter: 5000 });
      expect(r1.status).toBe(200);
      expect(Number(closingOf(r1.json).appliedPrice)).toBe(900);
      expect(closingOf(r1.json).newPricePerLiter).toBeNull();
      expect((await post({ closingLiters: 18800, reason: "PRICE_CHANGE" })).json.error?.code).toBe("no_price_change");

      // Price moves: the session says a reading is due, and the job tells the station once.
      await setPrice(950);
      const g = (await (await getSession(new Request("http://acme.opstrack.test/x"), ctx)).json()) as Json;
      expect(g.data).toMatchObject({ readingDue: true, priceChange: { from: 900, to: 950 } });
      expect((await announceEffectivePrices()).notified).toBe(1);
      expect((await announceEffectivePrices()).notified).toBe(0);
      expect(await prisma.notificationMessage.count({ where: { tenantId: t.id, title: { contains: "is now ₦950" } } })).toBe(1);

      // Interim reading: litres so far at 900, the next segment at 950.
      const r2 = await post({ closingLiters: 18500, reason: "PRICE_CHANGE", newPricePerLiter: 1 });
      expect(Number(closingOf(r2.json).appliedPrice)).toBe(900);
      expect(Number(closingOf(r2.json).newPricePerLiter)).toBe(950);

      // Next move with no interim reading: charged at the running price, flagged for review.
      await setPrice(1000);
      const r3 = await post({ closingLiters: 18000, reason: "END_OF_DAY" });
      expect(Number(closingOf(r3.json).appliedPrice)).toBe(950);
      expect(r3.json.data!.priceChange).toMatchObject({ from: 950, to: 1000, missed: true });
      const ticket = await prisma.ticket.findUnique({ where: { sourceKey: `price-segment:${closingOf(r3.json).id}` } });
      expect(ticket?.title).toContain("without an interim reading");
      actor = null;
    });
  });
});
