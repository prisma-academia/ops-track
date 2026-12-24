import { describe, expect, it, vi } from "vitest";

let actor: { kind: "tenant"; tenantId: string; userId: string; isOwner: boolean; permissions: Set<string>; activeModules: string[]; organizationId: null } | null = null;
vi.mock("@/lib/api/csrf-guard", () => ({ requireCsrf: vi.fn(async () => undefined) }));
vi.mock("@/lib/auth/guards", async (orig) => ({
  ...(await orig<typeof import("@/lib/auth/guards")>()),
  requireTenantActor: vi.fn(async () => actor),
}));

import { POST as createTransports } from "@/app/api/tenant/fleet/transports/route";
import { PATCH as patchTransport } from "@/app/api/tenant/fleet/transports/[id]/route";
import { POST as milestone } from "@/app/api/tenant/fleet/transports/[id]/milestones/route";
import { runWithContext } from "@/lib/db/tenant-context";
import { makeTenant, prisma, uniq } from "./helpers";

type Json = { data?: { transports?: { id: string }[] }; error?: { code: string } };
const req = (method: string, body: unknown) => new Request("http://haul.opstrack.test/x", { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const call = async (res: Promise<Response>) => { const r = await res; return { status: r.status, json: (await r.json()) as Json }; };

describe("FLT-002 trip lifecycle", () => {
  it("snapshots settings, stamps milestones and status changes, and refuses illegal moves", async () => {
    const t = await makeTenant("Lifecycle Haulage");
    await runWithContext({ mode: "tenant-admin", tenantId: t.id }, async () => {
      const owner = await prisma.tenantUser.create({ data: { tenantId: t.id, email: `${uniq("o")}@example.com`, passwordHash: "x", isOwner: true } as never });
      actor = { kind: "tenant", tenantId: t.id, userId: owner.id, isOwner: true, permissions: new Set(), activeModules: ["FLEET"], organizationId: null };
      const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

      const made = await call(createTransports(req("POST", { assignments: [{ isOneTime: true, oneTimeTransporterName: "Sahel", oneTimeTruckPlate: uniq("KAN-"), oneTimeDriverName: "Musa", destination: "Kano", ratePerLiter: 5, litersCarried: 33_000 }] })));
      expect(made.status).toBe(200);
      const id = made.json.data!.transports![0].id;
      const row = await prisma.transport.findUniqueOrThrow({ where: { id } });
      expect(row.fleetSettingsSnapshot).toBeTruthy();
      expect(row.departedAt).toBeTruthy();

      // Loaded can't be after departure; arrival can.
      const late = new Date(row.departedAt!.getTime() + 60_000).toISOString();
      expect((await call(milestone(req("POST", { milestone: "LOADED", at: late }), ctx(id)))).json.error?.code).toBe("milestone_order");
      expect((await call(milestone(req("POST", { milestone: "ARRIVED" }), ctx(id)))).status).toBe(200);

      // A trip with drops can't be cancelled.
      await prisma.delivery.create({ data: { tenantId: t.id, transportId: id, litersDespatched: 33_000, amountPerLiter: 800 } });
      expect((await call(patchTransport(req("PATCH", { status: "CANCELLED" }), ctx(id)))).json.error?.code).toBe("trip_has_drops");

      // Complete → stamped and logged; a completed trip can't be cancelled; reopen clears the stamps.
      expect((await call(patchTransport(req("PATCH", { status: "COMPLETED" }), ctx(id)))).status).toBe(200);
      const done = await prisma.transport.findUniqueOrThrow({ where: { id } });
      expect(done.completedAt).toBeTruthy();
      expect((await call(patchTransport(req("PATCH", { status: "CANCELLED" }), ctx(id)))).json.error?.code).toBe("invalid_transition");
      expect((await call(milestone(req("POST", { milestone: "ARRIVED" }), ctx(id)))).json.error?.code).toBe("invalid_transition");
      expect((await call(patchTransport(req("PATCH", { status: "IN_TRANSIT" }), ctx(id)))).status).toBe(200);
      const reopened = await prisma.transport.findUniqueOrThrow({ where: { id } });
      expect(reopened.completedAt).toBeNull();

      const log = await prisma.stateTransition.findMany({ where: { aggregateId: id }, orderBy: { createdAt: "asc" }, select: { action: true, toState: true } });
      expect(log.map((l) => l.action)).toEqual(["complete", "reopen"]);
    });
  });
});
