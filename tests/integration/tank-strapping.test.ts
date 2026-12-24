import { describe, expect, it, vi } from "vitest";

let actor: { kind: "tenant"; tenantId: string; userId: string; isOwner: boolean; permissions: Set<string>; activeModules: ("STATION" | "FLEET")[]; organizationId: null } | null = null;
vi.mock("@/lib/api/csrf-guard", () => ({ requireCsrf: vi.fn(async () => undefined) }));
vi.mock("@/lib/auth/guards", async (orig) => ({ ...(await orig<typeof import("@/lib/auth/guards")>()), requireTenantActor: vi.fn(async () => actor) }));

import { GET as getChart, POST as postChart } from "@/app/api/tenant/stations/[id]/tanks/[tankId]/strapping/route";
import { GET as compute } from "@/app/api/tenant/stations/[id]/tanks/[tankId]/strapping/compute/route";
import { POST as recordDip } from "@/app/api/tenant/stations/[id]/dippings/route";
import { runWithContext } from "@/lib/db/tenant-context";
import { makeTenant, prisma, uniq } from "./helpers";

const CHART = "cm,litres\n0,0\n50,4000\n100,10000\n200,24000\n250,33000\n";
const json = (method: string, body?: unknown, qs = "") => new Request(`http://tanks.opstrack.test/x${qs}`, { method, headers: { "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
const read = async (r: Response) => ({ status: r.status, body: (await r.json()) as { data: Record<string, unknown> | null; error: { code: string } | null } });

describe("STN-002 strapping charts and cm dips", () => {
  it("uploads a chart, previews a dip, and records a cm dip as net litres", async () => {
    const t = await makeTenant("Strapping Fuels");
    await runWithContext({ mode: "tenant-admin", tenantId: t.id }, async () => {
      const org = await prisma.organization.create({ data: { tenantId: t.id, name: "HQ", slug: uniq("o") } });
      const st = await prisma.station.create({ data: { tenantId: t.id, organizationId: org.id, code: uniq("S"), name: "Kano Rd" } });
      const tank = await prisma.tank.create({ data: { tenantId: t.id, stationId: st.id, name: "PMS 1", productType: "PMS", capacity: 33000, currentLiters: 0 } });
      const user = await prisma.tenantUser.create({ data: { tenantId: t.id, email: `${uniq("u")}@example.com`, passwordHash: "x", isOwner: true } as never });
      actor = { kind: "tenant", tenantId: t.id, userId: user.id, isOwner: true, permissions: new Set(), activeModules: ["STATION"], organizationId: null };
      const ctx = { params: Promise.resolve({ id: st.id, tankId: tank.id }) };

      // No chart yet: a cm dip is refused, litres still work as before.
      expect((await read(await compute(json("GET", undefined, "?dipCm=100"), ctx))).body.error?.code).toBe("no_strapping_chart");

      // A chart bigger than the tank is refused.
      expect((await postChart(json("POST", { csv: "0,0\n100,40000" }), ctx)).status).toBe(400);
      const up = await read(await postChart(json("POST", { csv: CHART, sourceName: "Calibration 2026" }), ctx));
      expect(up.status).toBe(201);
      expect((await read(await getChart(json("GET"), ctx))).body.data).toMatchObject({ chart: { version: 1, rows: 5 } });

      const preview = await read(await compute(json("GET", undefined, "?dipCm=150&waterCm=5&temperatureC=30"), ctx));
      expect(preview.body.data).toMatchObject({ grossLiters: 17000, waterLiters: 400, netLiters: 16600, chartVersion: 1 });

      const rec = await recordDip(json("POST", { tankId: tank.id, dipCm: 150, waterCm: 5, temperatureC: 30, reason: "ROUTINE" }), { params: Promise.resolve({ id: st.id }) });
      expect(rec.status).toBeLessThan(300);
      const dip = await prisma.tankDipping.findFirstOrThrow({ where: { tankId: tank.id } });
      expect([Number(dip.dippingLiters), Number(dip.dipCm), Number(dip.waterLiters)]).toEqual([16600, 150, 400]);
      expect(Number(dip.liters15)).toBeLessThan(16600);
      expect(Number((await prisma.tank.findUniqueOrThrow({ where: { id: tank.id } })).currentLiters)).toBe(16600);

      // Neither litres nor cm: a clear validation error.
      expect((await read(await recordDip(json("POST", { tankId: tank.id, reason: "ROUTINE" }), { params: Promise.resolve({ id: st.id }) }))).body.error?.code).toBe("validation_error");
    });
  });
});
