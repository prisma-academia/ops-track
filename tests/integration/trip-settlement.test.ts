import { describe, expect, it, vi } from "vitest";

let actor: { kind: "tenant"; tenantId: string; userId: string; isOwner: boolean; permissions: Set<string>; activeModules: string[]; organizationId: null } | null = null;
vi.mock("@/lib/api/csrf-guard", () => ({ requireCsrf: vi.fn(async () => undefined) }));
vi.mock("@/lib/auth/guards", async (orig) => ({
  ...(await orig<typeof import("@/lib/auth/guards")>()),
  requireTenantActor: vi.fn(async () => actor),
}));

import { POST as prepare } from "@/app/api/tenant/fleet/transports/[id]/settlement/route";
import { PATCH as act } from "@/app/api/tenant/fleet/settlements/[settlementId]/route";
import { PATCH as patchTransport } from "@/app/api/tenant/fleet/transports/[id]/route";
import { transporterBalance, transporterStatement } from "@/lib/fleet/settlement";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { runWithContext } from "@/lib/db/tenant-context";
import { trialBalance } from "@/lib/ledger/post";
import { makeTenant, prisma, uniq } from "./helpers";

type Json = { data?: { settlement?: { id: string; feeNet: string; feeGross: string } }; error?: { code: string } };
const req = (method: string, body: unknown) => new Request("http://haul.opstrack.test/x", { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const call = async (res: Promise<Response>) => { const r = await res; return { status: r.status, json: (await r.json()) as Json }; };

describe("FLT-005 trip settlement", () => {
  it("prepares, needs a second person to approve, freezes the trip, and feeds the transporter's balance", async () => {
    const t = await makeTenant("Settle Haulage");
    await runWithContext({ mode: "tenant-admin", tenantId: t.id }, async () => {
      const clerk = await prisma.tenantUser.create({ data: { tenantId: t.id, email: `${uniq("c")}@example.com`, passwordHash: "x", isOwner: false } as never });
      const manager = await prisma.tenantUser.create({ data: { tenantId: t.id, email: `${uniq("m")}@example.com`, passwordHash: "x", isOwner: false } as never });
      const perms = new Set([PERMISSIONS.TENANT_FLEET_PAYMENTS_WRITE.key]);
      const as = (u: { id: string }) => { actor = { kind: "tenant", tenantId: t.id, userId: u.id, isOwner: false, permissions: perms, activeModules: ["FLEET"], organizationId: null }; };

      const transporter = await prisma.transporter.create({ data: { tenantId: t.id, name: "Sahel Haulage" } });
      const trip = await prisma.transport.create({ data: { tenantId: t.id, transporterId: transporter.id, destination: "Kano", ratePerLiter: 12, litersCarried: 33_000, status: "IN_TRANSIT" } });
      const ctx = { params: Promise.resolve({ id: trip.id }) };

      as(clerk);
      expect((await call(prepare(req("POST", {}), ctx))).json.error?.code).toBe("trip_not_finished");
      await prisma.transport.update({ where: { id: trip.id }, data: { status: "COMPLETED" } });
      const made = await call(prepare(req("POST", {}), ctx));
      expect(made.status).toBe(200);
      const s = made.json.data!.settlement!;
      expect(Number(s.feeGross)).toBe(396_000);
      const sctx = { params: Promise.resolve({ settlementId: s.id }) };

      // The preparer can't approve.
      expect((await call(act(req("PATCH", { action: "approve" }), sctx))).json.error?.code).toBe("sod_self_review");
      as(manager);
      expect((await call(act(req("PATCH", { action: "approve" }), sctx))).status).toBe(200);
      expect((await call(prepare(req("POST", {}), ctx))).json.error?.code).toBe("invalid_transition");
      // DM-003: the approved fee is a transport cost owed to the transporter.
      const tb = Object.fromEntries((await trialBalance(t.id)).rows.map((r) => [r.code, Number(r.balance)]));
      expect(tb).toMatchObject({ "5100": 396_000, "2010": 396_000 });

      // An approved settlement freezes the trip.
      actor = { ...actor!, isOwner: true };
      expect((await call(patchTransport(req("PATCH", { status: "IN_TRANSIT" }), ctx))).json.error?.code).toBe("trip_settled");

      // Paid is derived: 300,000 paid leaves 96,000 owed.
      await prisma.transaction.create({ data: { tenantId: t.id, type: "OUTFLOW", category: "TRANSPORT_PAYMENT", amount: 300_000, transportId: trip.id, transporterId: transporter.id } });
      expect(await transporterBalance(t.id, transporter.id)).toMatchObject({ settled: 396_000, paid: 300_000, balance: 96_000 });

      const from = new Date(Date.now() - 86_400_000), to = new Date(Date.now() + 86_400_000);
      const st = await transporterStatement(t.id, transporter.id, from, to);
      expect(st.opening).toBe(0);
      expect(st.entries.map((e) => e.kind)).toEqual(["settlement", "payment"]);
      expect(st.closing).toBe(96_000);
    });
  });
});
