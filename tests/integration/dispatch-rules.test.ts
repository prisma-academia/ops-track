import { describe, expect, it, vi } from "vitest";

let actor: { kind: "tenant"; tenantId: string; userId: string; isOwner: boolean; permissions: Set<string>; activeModules: string[]; organizationId: null } | null = null;
vi.mock("@/lib/api/csrf-guard", () => ({ requireCsrf: vi.fn(async () => undefined) }));
vi.mock("@/lib/auth/guards", async (orig) => ({
  ...(await orig<typeof import("@/lib/auth/guards")>()),
  requireTenantActor: vi.fn(async () => actor),
}));

import { POST as createTransports } from "@/app/api/tenant/fleet/transports/route";
import { PATCH as patchTransport } from "@/app/api/tenant/fleet/transports/[id]/route";
import { dispatchBoard } from "@/lib/fleet/dispatch";
import { runWithContext } from "@/lib/db/tenant-context";
import { makeTenant, prisma, uniq } from "./helpers";

type Json = { data?: { transports?: { id: string }[] }; error?: { code: string } };
const req = (method: string, body: unknown) => new Request("http://haul.opstrack.test/x", { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const call = async (res: Promise<Response>) => { const r = await res; return { status: r.status, json: (await r.json()) as Json }; };

describe("FLT-003 dispatch rules and board", () => {
  it("enforces capacity and one trip at a time, and the board shows what's left to lift", async () => {
    const t = await makeTenant("Dispatch Haulage");
    await runWithContext({ mode: "tenant-admin", tenantId: t.id }, async () => {
      const owner = await prisma.tenantUser.create({ data: { tenantId: t.id, email: `${uniq("o")}@example.com`, passwordHash: "x", isOwner: true } as never });
      actor = { kind: "tenant", tenantId: t.id, userId: owner.id, isOwner: true, permissions: new Set(), activeModules: ["FLEET"], organizationId: null };
      const transporter = await prisma.transporter.create({ data: { tenantId: t.id, name: "Own fleet" } });
      const t33 = await prisma.truck.create({ data: { tenantId: t.id, transporterId: transporter.id, name: uniq("KAN-"), capacityLiters: 33_000 } });
      const t45 = await prisma.truck.create({ data: { tenantId: t.id, transporterId: transporter.id, name: uniq("KAN-"), capacityLiters: 45_000 } });
      const musa = await prisma.driver.create({ data: { tenantId: t.id, transporterId: transporter.id, firstName: "Musa", lastName: "Bello" } });
      const order = await prisma.order.create({ data: { tenantId: t.id, productType: "PMS", litersOrdered: 78_000, status: "CONFIRMED", reference: uniq("PO-") } });
      const leg = (truckId: string, litersCarried: number, driverId?: string) => ({ transporterId: transporter.id, truckId, driverId, destination: "Kano", ratePerLiter: 5, litersCarried });
      const dispatch = (...assignments: unknown[]) => call(createTransports(req("POST", { orderId: order.id, assignments })));

      expect((await dispatch(leg(t33.id, 40_000))).json.error?.code).toBe("over_capacity");
      expect((await dispatch(leg(t33.id, 20_000), leg(t33.id, 10_000))).json.error?.code).toBe("truck_busy");
      const first = await dispatch(leg(t33.id, 33_000, musa.id));
      expect(first.status).toBe(200);
      expect((await dispatch(leg(t33.id, 10_000))).json.error?.code).toBe("truck_busy");
      expect((await dispatch(leg(t45.id, 10_000, musa.id))).json.error?.code).toBe("driver_busy");

      const board = await dispatchBoard(t.id);
      const row = board.orders.find((o) => o.id === order.id)!;
      expect(row.remaining).toBe(45_000);
      expect(row.suggestions.map((s) => s.truckId)).toEqual([t45.id]); // t33 is on the road
      expect(board.trips).toHaveLength(1);

      // Finish the first trip, put t33 on a new one, then try to reopen the first.
      const firstId = first.json.data!.transports![0].id;
      expect((await call(patchTransport(req("PATCH", { status: "COMPLETED" }), { params: Promise.resolve({ id: firstId }) }))).status).toBe(200);
      expect((await dispatch(leg(t33.id, 30_000))).status).toBe(200);
      expect((await call(patchTransport(req("PATCH", { status: "IN_TRANSIT" }), { params: Promise.resolve({ id: firstId }) }))).json.error?.code).toBe("truck_busy");

      // FLT-013: one creation endpoint; it also accepts an invitation, and the old /fulfill URL is an alias.
      const { POST: fulfil } = await import("@/app/api/tenant/fleet/transports/fulfill/route");
      expect(fulfil).toBe(createTransports);
      const inv = await prisma.transportInvitation.create({ data: { tenantId: t.id, orderId: order.id, transporterId: transporter.id, destination: "Kano", litersRequested: 5_000 } });
      const viaInvite = await call(createTransports(req("POST", { orderId: order.id, invitationId: inv.id, assignments: [{ ...leg(t45.id, "5000" as unknown as number) }] })));
      expect(viaInvite.status).toBe(200);
      expect((await prisma.transportInvitation.findUniqueOrThrow({ where: { id: inv.id } })).status).toBe("ACCEPTED");
    });
  });
});
