import { describe, expect, it, vi } from "vitest";

let actor: { kind: "tenant"; tenantId: string; userId: string; isOwner: boolean; permissions: Set<string>; activeModules: string[]; organizationId: null } | null = null;
vi.mock("@/lib/api/csrf-guard", () => ({ requireCsrf: vi.fn(async () => undefined) }));
vi.mock("@/lib/auth/guards", async (orig) => ({
  ...(await orig<typeof import("@/lib/auth/guards")>()),
  requireTenantActor: vi.fn(async () => actor),
}));

import { POST as report } from "@/app/api/tenant/fleet/transports/[id]/incidents/route";
import { PATCH as act } from "@/app/api/tenant/fleet/incidents/[incidentId]/route";
import { runWithContext } from "@/lib/db/tenant-context";
import { makeTenant, prisma, uniq } from "./helpers";

type Json = { data?: { incident?: { id: string; lossLogId: string | null; economicImpact: string | null } }; error?: { code: string } };
const req = (method: string, body: unknown) => new Request("http://haul.opstrack.test/x", { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const call = async (res: Promise<Response>) => { const r = await res; return { status: r.status, json: (await r.json()) as Json }; };

describe("FLT-006 trip incidents", () => {
  it("records losses with who bears them, tracks the claim, and a total loss closes the trip", async () => {
    const t = await makeTenant("Incident Haulage");
    await runWithContext({ mode: "tenant-admin", tenantId: t.id }, async () => {
      const owner = await prisma.tenantUser.create({ data: { tenantId: t.id, email: `${uniq("o")}@example.com`, passwordHash: "x", isOwner: true } as never });
      actor = { kind: "tenant", tenantId: t.id, userId: owner.id, isOwner: true, permissions: new Set(), activeModules: ["FLEET"], organizationId: null };
      const order = await prisma.order.create({ data: { tenantId: t.id, productType: "PMS", litersOrdered: 33_000, status: "ASSIGNED" } });
      const trip = await prisma.transport.create({ data: { tenantId: t.id, orderId: order.id, destination: "Kano", ratePerLiter: 5, litersCarried: 33_000, productType: "PMS" } });
      const ctx = { params: Promise.resolve({ id: trip.id }) };
      const at = new Date(Date.now() - 3_600_000).toISOString();

      // Breakdown, no product lost: no loss log.
      const breakdown = await call(report(req("POST", { type: "BREAKDOWN", occurredAt: at, description: "Gearbox failed near Zaria" }), ctx));
      expect(breakdown.status).toBe(200);
      expect(breakdown.json.data!.incident!.lossLogId).toBeNull();

      // Can't lose more than is on the truck.
      expect((await call(report(req("POST", { type: "ROBBERY", occurredAt: at, description: "Armed robbery at night", litresLost: 40_000 }), ctx))).status).toBe(400);

      // Robbery with 5,000 L: loss log with its economic impact; trip deductions recomputed.
      const robbery = await call(report(req("POST", { type: "ROBBERY", occurredAt: at, description: "Armed robbery at night", litresLost: 5_000, cost: 20_000 }), ctx));
      expect(robbery.status).toBe(200);
      const inc = robbery.json.data!.incident!;
      const loss = await prisma.transportLossLog.findUniqueOrThrow({ where: { id: inc.lossLogId! } });
      expect(loss).toMatchObject({ lossType: "THEFT", economicImpact: inc.economicImpact });
      expect(Number((await prisma.transport.findUniqueOrThrow({ where: { id: trip.id } })).litersLost)).toBeGreaterThanOrEqual(5_000);

      // Insurance claim: settled needs the amount recovered.
      const ictx = { params: Promise.resolve({ incidentId: inc.id }) };
      expect((await call(act(req("PATCH", { action: "claim", claimStatus: "SETTLED" }), ictx))).status).toBe(400);
      expect((await call(act(req("PATCH", { action: "claim", claimStatus: "FILED", claimRef: "CLM-881", claimAmount: 4_100_000 }), ictx))).status).toBe(200);

      // Total loss closes the trip as LOSS and moves the order on.
      expect((await call(act(req("PATCH", { action: "total_loss", resolution: "Truck and load not recovered" }), ictx))).status).toBe(200);
      const closed = await prisma.transport.findUniqueOrThrow({ where: { id: trip.id } });
      expect(closed.status).toBe("LOSS");
      expect(closed.completedAt).toBeTruthy();
      expect((await call(act(req("PATCH", { action: "resolve", resolution: "again" }), ictx))).json.error?.code).toBe("invalid_transition");
      // No new incidents on a closed trip.
      expect((await call(report(req("POST", { type: "OTHER", occurredAt: at, description: "Late report" }), ctx))).json.error?.code).toBe("invalid_transition");
      const steps = await prisma.stateTransition.findMany({ where: { aggregateId: { in: [inc.id, trip.id] } }, select: { aggregateType: true, action: true } });
      expect(steps).toEqual(expect.arrayContaining([{ aggregateType: "TripIncident", action: "total_loss" }, { aggregateType: "Transport", action: "lose" }]));
    });
  });
});
