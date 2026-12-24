import { describe, expect, it, vi } from "vitest";
import { PERMISSIONS, type TenantActor } from "@/lib/auth/permissions";

let actor: TenantActor | null = null;
vi.mock("@/lib/api/csrf-guard", () => ({ requireCsrf: vi.fn(async () => undefined) }));
vi.mock("@/lib/auth/guards", async (orig) => ({
  ...(await orig<typeof import("@/lib/auth/guards")>()),
  requireTenantActor: vi.fn(async () => actor),
}));

import { POST as dischargeDips } from "@/app/api/tenant/waybills/[id]/dippings/route";
import { PATCH as arrive } from "@/app/api/tenant/waybills/[id]/route";
import { PATCH as cancel } from "@/app/api/tenant/waybills/[id]/cancel/route";
import { computeLitersSoldForClosing } from "@/lib/dipping/closing-interval";
import { closingWindow, receiptLitres } from "@/lib/dipping/receipts";
import { runWithContext } from "@/lib/db/tenant-context";
import { makeTenant, prisma, uniq } from "./helpers";

type Json = { data?: Record<string, unknown>; error?: { code: string } };
const call = async (fn: (r: Request, c: { params: Promise<{ id: string }> }) => Promise<Response>, id: string, method: string, body: object) => {
  const res = await fn(new Request("http://acme.opstrack.test/x", { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) }), { params: Promise.resolve({ id }) });
  return { status: res.status, json: (await res.json()) as Json };
};

describe("INV-002 discharge during an open session", () => {
  it("lets trucks discharge into a selling tank, counts the receipt in sold litres, and closes the shortcuts", async () => {
    const t = await makeTenant("Receipt Fuels");
    await runWithContext({ mode: "tenant-admin", tenantId: t.id }, async () => {
      const org = await prisma.organization.create({ data: { tenantId: t.id, name: "HQ", slug: uniq("o") } });
      const station = await prisma.station.create({ data: { tenantId: t.id, organizationId: org.id, code: uniq("ST-"), name: "Hadejia Road" } });
      const tank = await prisma.tank.create({ data: { tenantId: t.id, stationId: station.id, name: "PMS 1", productType: "PMS", capacity: 33000, currentLiters: 8000 } as never });
      const user = await prisma.tenantUser.create({ data: { tenantId: t.id, email: `${uniq("m")}@example.com`, passwordHash: "x", stationPermissions: [PERMISSIONS.TENANT_WAYBILLS_WRITE.key] } as never });
      actor = { kind: "tenant", userId: user.id, tenantId: t.id, isOwner: false, organizationId: null, activeModules: ["STATION"], permissions: new Set(user.stationPermissions) };

      const opened = new Date(Date.now() - 4 * 3_600_000);
      const session = await prisma.dippingSession.create({ data: { tenantId: t.id, stationId: station.id, tankId: tank.id, openingLiters: 10000, pricePerLiter: 900, openedAt: opened } });
      const c1 = await prisma.dippingClosing.create({ data: { tenantId: t.id, sessionId: session.id, closingLiters: 8000, reason: "ROUTINE", appliedPrice: 900, recordedAt: new Date(Date.now() - 3 * 3_600_000) } });

      const mkAllocation = async () => {
        const waybill = await prisma.waybill.create({ data: { tenantId: t.id, number: uniq("WB-"), productType: "PMS", litersLoaded: 12000, truckPlate: "KAN-123-XY", driverName: "Musa", recordedById: user.id } });
        return prisma.waybillAllocation.create({ data: { tenantId: t.id, waybillId: waybill.id, stationId: station.id, litersToDispense: 12000, costPerLiter: 850, transportationCost: 0 } });
      };

      // Arrival with tank + litres no longer completes the receipt.
      const alloc = await mkAllocation();
      const a = await call(arrive, alloc.id, "PATCH", { tankId: tank.id, litersReceived: 12000, truckNumberVerified: true });
      expect(a.status).toBe(200);
      const afterArrival = await prisma.waybillAllocation.findUniqueOrThrow({ where: { id: alloc.id } });
      expect(afterArrival.status).toBe("DELIVERED");
      expect(afterArrival.litersReceived == null || Number(afterArrival.litersReceived) === 0).toBe(true);

      // Discharge while the session is open: allowed, attributed, timed.
      const d = await call(dischargeDips, alloc.id, "POST", { dippings: [{ tankId: tank.id, beforeLiters: 8000, afterLiters: 19950 }], completeWithShortage: true });
      expect(d.status).toBe(200);
      const dip = await prisma.waybillDipping.findFirstOrThrow({ where: { waybillAllocationId: alloc.id } });
      expect(dip.sessionId).toBe(session.id);
      expect(dip.dischargedAt).toBeInstanceOf(Date);
      // INV-001: three-way match on completion. 12,000 allocated, 11,950 in, 0.3% (36 L) allowed → 14 L chargeable.
      expect((d.json.data as { match?: unknown }).match).toMatchObject({ status: "DISPUTED", shortage: 50, allowance: 36, chargeable: 14, attribution: "UNASSIGNED" });
      const matched = await prisma.waybillAllocation.findUniqueOrThrow({ where: { id: alloc.id } });
      expect(matched.matchStatus).toBe("DISPUTED");
      expect(matched.matchSnapshot).toMatchObject({ ticketLitres: 12000, receivedLitres: 11950, tolerancePct: 0.3, product: "PMS" });

      // Next reading: 18,500 left → sold = 8,000 + 11,950 − 18,500 = 1,450 (not 0, not negative).
      const c2 = await prisma.dippingClosing.create({ data: { tenantId: t.id, sessionId: session.id, closingLiters: 18500, reason: "ROUTINE", appliedPrice: 900 } });
      const s = await prisma.dippingSession.findUniqueOrThrow({ where: { id: session.id }, include: { closings: { orderBy: { recordedAt: "asc" } } } });
      const win = closingWindow(s, c2.id);
      const received = await receiptLitres(prisma, { tenantId: t.id, tankId: tank.id, after: win.from, upTo: win.to });
      expect(received).toBe(11950);
      expect(computeLitersSoldForClosing(s, c2.id, received)).toBe(1450);
      // The earlier interval is unaffected.
      const w1 = closingWindow(s, c1.id);
      expect(computeLitersSoldForClosing(s, c1.id, await receiptLitres(prisma, { tenantId: t.id, tankId: tank.id, after: w1.from, upTo: w1.to }))).toBe(2000);

      // Cancelling after discharge is refused; before discharge it works.
      await prisma.waybillAllocation.update({ where: { id: alloc.id }, data: { status: "DELIVERED" } });
      expect((await call(cancel, alloc.id, "PATCH", { cancellationReason: "Wrong truck" })).json.error?.code).toBe("discharge_recorded");
      const fresh = await mkAllocation();
      expect((await call(cancel, fresh.id, "PATCH", { cancellationReason: "Truck diverted" })).status).toBe(200);
      actor = null;
    });
  });
});
