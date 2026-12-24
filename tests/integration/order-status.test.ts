import { describe, expect, it, vi } from "vitest";

let actor: { kind: "tenant"; tenantId: string; userId: string; isOwner: boolean; permissions: Set<string>; activeModules: string[]; organizationId: null } | null = null;
vi.mock("@/lib/api/csrf-guard", () => ({ requireCsrf: vi.fn(async () => undefined) }));
vi.mock("@/lib/auth/guards", async (orig) => ({
  ...(await orig<typeof import("@/lib/auth/guards")>()),
  requireTenantActor: vi.fn(async () => actor),
}));

import { POST as createTransports } from "@/app/api/tenant/fleet/transports/route";
import { PATCH as patchOrder } from "@/app/api/tenant/fleet/orders/[id]/route";
import { syncOrderStatus } from "@/lib/fleet/order-status";
import { runWithContext } from "@/lib/db/tenant-context";
import { makeTenant, prisma, uniq } from "./helpers";

type Json = { data?: Record<string, unknown>; error?: { code: string } };
const req = (method: string, body: unknown) => new Request("http://haul.opstrack.test/x", { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const json = async (res: Response) => ({ status: res.status, json: (await res.json()) as Json });

describe("FLT-001 derived order status", () => {
  it("moves with the trips, refuses hand-set statuses and locks terms once lifting starts", async () => {
    const t = await makeTenant("Derived Haulage");
    await runWithContext({ mode: "tenant-admin", tenantId: t.id }, async () => {
      const owner = await prisma.tenantUser.create({ data: { tenantId: t.id, email: `${uniq("o")}@example.com`, passwordHash: "x", isOwner: true } as never });
      actor = { kind: "tenant", tenantId: t.id, userId: owner.id, isOwner: true, permissions: new Set(), activeModules: ["FLEET"], organizationId: null };
      const order = await prisma.order.create({ data: { tenantId: t.id, productType: "PMS", litersOrdered: 66_000, pricePerLitre: 800, status: "CONFIRMED" } });
      const trip = (litersCarried: number, orderId = order.id) =>
        createTransports(req("POST", { orderId, assignments: [{ isOneTime: true, oneTimeTransporterName: "Sahel Haulage", oneTimeTruckPlate: uniq("KAN-"), oneTimeDriverName: "Musa", destination: "Kano", ratePerLiter: 5, litersCarried }] })).then(json);
      const patch = (body: unknown, id = order.id) => patchOrder(req("PATCH", body), { params: Promise.resolve({ id }) }).then(json);
      const status = async (id = order.id) => (await prisma.order.findUniqueOrThrow({ where: { id } })).status;

      expect((await trip(33_000)).status).toBe(200);
      expect(await status()).toBe("ASSIGNED"); // lifting: 33,000 of 66,000

      expect((await patch({ status: "COMPLETED" })).json.error?.code).toBe("status_derived");
      expect((await patch({ litersOrdered: 70_000 })).json.error?.code).toBe("order_locked");
      expect((await patch({ status: "CANCELLED" })).json.error?.code).toBe("order_has_trips");
      expect((await trip(40_000)).status).toBe(409); // more than is left to lift

      expect((await trip(33_000)).status).toBe(200);
      expect(await status()).toBe("IN_TRANSIT");

      await prisma.transport.updateMany({ where: { orderId: order.id }, data: { status: "COMPLETED" } });
      expect(await syncOrderStatus(order.id)).toBe("DELIVERED");

      // A cancelled order takes no trips.
      const other = await prisma.order.create({ data: { tenantId: t.id, productType: "AGO", litersOrdered: 10_000, status: "CONFIRMED" } });
      expect((await patch({ status: "CANCELLED" }, other.id)).status).toBe(200);
      expect((await trip(5_000, other.id)).json.error?.code).toBe("order_not_open");
    });
  });
});
