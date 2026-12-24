import { describe, expect, it, vi } from "vitest";

let actor: { kind: "tenant"; tenantId: string; userId: string; isOwner: boolean; permissions: Set<string>; activeModules: ("STATION" | "FLEET")[]; organizationId: null } | null = null;
vi.mock("@/lib/api/csrf-guard", () => ({ requireCsrf: vi.fn(async () => undefined) }));
vi.mock("@/lib/auth/guards", async (orig) => ({ ...(await orig<typeof import("@/lib/auth/guards")>()), requireTenantActor: vi.fn(async () => actor) }));

import { GET as report, POST as setMode } from "@/app/api/tenant/policy/measurement-mode/route";
import { PUT as putPolicy } from "@/app/api/tenant/policy/route";
import { getTenantPolicy } from "@/lib/tenant/policy";
import { runWithContext } from "@/lib/db/tenant-context";
import { makeTenant, prisma, uniq } from "./helpers";

const req = (method: string, body?: unknown) => new Request("http://modes.opstrack.test/x", { method, headers: { "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
const read = async (r: Response) => ({ status: r.status, body: (await r.json()) as { data: Record<string, unknown> | null; error: { code: string; message: string } | null } });
const tank = (dip: number, meter: number) => ({ tankId: "t1", name: "PMS 1", product: "PMS", litresSold: dip, meterLitres: meter, dipMinusMeter: dip - meter, closingLitres: 0, endOfDayClosed: true, needsClosing: false });

describe("STN-010 measurement mode migration", () => {
  it("moves DIP → HYBRID → METER one step at a time, on dual-run evidence or an owner's reason", async () => {
    const t = await makeTenant("Modes Fuels");
    await runWithContext({ mode: "tenant-admin", tenantId: t.id }, async () => {
      const org = await prisma.organization.create({ data: { tenantId: t.id, name: "HQ", slug: uniq("o") } });
      const st = await prisma.station.create({ data: { tenantId: t.id, organizationId: org.id, code: uniq("S"), name: "Jos Rd" } });
      const owner = await prisma.tenantUser.create({ data: { tenantId: t.id, email: `${uniq("o")}@example.com`, passwordHash: "x", isOwner: true } as never });
      actor = { kind: "tenant", tenantId: t.id, userId: owner.id, isOwner: true, permissions: new Set(), activeModules: ["STATION"], organizationId: null };
      const day = (daysAgo: number, dip: number, meter: number) =>
        prisma.stationDay.create({ data: { tenantId: t.id, stationId: st.id, businessDate: new Date(new Date().setUTCHours(0, 0, 0, 0) - daysAgo * 86_400_000), status: "APPROVED", approvedAt: new Date(), summary: { tanks: [tank(dip, meter)] } } });

      // Five days, one of them far off: not ready.
      for (let i = 1; i <= 4; i++) await day(i, 1000, 1002);
      await day(5, 1000, 900);
      const r1 = await read(await report(req("GET")));
      expect(r1.body.data).toMatchObject({ mode: "DIP", next: "HYBRID", ready: false });
      expect((await read(await setMode(req("POST", { mode: "METER" })))).body.error?.code).toBe("mode_step_too_far");
      expect((await read(await setMode(req("POST", { mode: "HYBRID" })))).body.error?.code).toBe("mode_not_ready");
      // The general policy screen can't skip the gate either.
      const current = await getTenantPolicy(t.id);
      const { version: _v, ...policy } = current;
      void _v;
      expect((await read(await putPolicy(req("PUT", { policy: { ...policy, measurementMode: "HYBRID" } })))).body.error?.code).toBe("mode_not_ready");

      // The owner overrides with a reason.
      const over = await read(await setMode(req("POST", { mode: "HYBRID", overrideReason: "Pilot station, meters recalibrated last week." })));
      expect(over.body.data).toMatchObject({ mode: "HYBRID", changed: true, overridden: true });

      // Two more weeks of close agreement: METER opens without an override.
      for (let i = 6; i <= 20; i++) await day(i, 1000, 1001);
      expect((await read(await report(req("GET")))).body.data).toMatchObject({ mode: "HYBRID", next: "METER", ready: true });
      expect((await read(await setMode(req("POST", { mode: "METER" })))).body.data).toMatchObject({ mode: "METER", overridden: false });

      // Stepping back is always allowed; non-owners can't change the mode.
      expect((await read(await setMode(req("POST", { mode: "DIP" })))).body.data).toMatchObject({ mode: "DIP" });
      actor = { ...actor, isOwner: false };
      expect((await setMode(req("POST", { mode: "HYBRID" }))).status).toBe(403);
    });
  });
});
