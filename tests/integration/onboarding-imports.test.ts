import { describe, expect, it, vi } from "vitest";

let actor: { kind: "tenant"; tenantId: string; userId: string; isOwner: boolean; permissions: Set<string>; activeModules: ("STATION" | "FLEET")[]; organizationId: null } | null = null;
vi.mock("@/lib/api/csrf-guard", () => ({ requireCsrf: vi.fn(async () => undefined) }));
vi.mock("@/lib/auth/guards", async (orig) => ({ ...(await orig<typeof import("@/lib/auth/guards")>()), requireTenantActor: vi.fn(async () => actor) }));

import { POST as preview } from "@/app/api/tenant/imports/[entity]/preview/route";
import { POST as apply } from "@/app/api/tenant/imports/[entity]/route";
import { GET as template } from "@/app/api/tenant/imports/[entity]/template/route";
import { GET as checklist, POST as skip } from "@/app/api/tenant/onboarding/route";
import { PERMISSIONS } from "@/lib/auth/guards";
import { runWithContext } from "@/lib/db/tenant-context";
import { makeTenant, prisma, uniq } from "./helpers";

type Json = { data: Record<string, unknown> | null; error: { code: string; message: string } | null };
const call = async (r: Promise<Response> | Response) => { const res = await r; return { status: res.status, json: (await res.json()) as Json }; };
const req = (body?: unknown) => new Request("http://x.opstrack.test/x", { method: body ? "POST" : "GET", headers: { "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
const ctx = (entity: string) => ({ params: Promise.resolve({ entity }) });

describe("PLAT-003 imports and the go-live checklist", () => {
  it("previews, applies idempotently, links rows to what exists, and tracks setup progress", async () => {
    const t = await makeTenant("Import Fuels");
    await runWithContext({ mode: "tenant-admin", tenantId: t.id }, async () => {
      await prisma.tenant.update({ where: { id: t.id }, data: { activeModules: ["STATION", "FLEET"] } });
      const owner = await prisma.tenantUser.create({ data: { tenantId: t.id, email: `${uniq("o")}@example.com`, passwordHash: "x", isOwner: true } as never });
      actor = { kind: "tenant", tenantId: t.id, userId: owner.id, isOwner: true, permissions: new Set(), activeModules: ["STATION", "FLEET"], organizationId: null };

      const steps = async () => Object.fromEntries(((await call(checklist(req()))).json.data!.steps as { key: string; status: string }[]).map((s) => [s.key, s.status]));
      expect((await steps()).stations).toBe("todo");

      // Stations need an organisation first.
      const stationsCsv = 'code,name,state\nKAN-01,"Zaria Road",Kano\nKAN-02,Hotoro,Kano\n';
      expect((await call(apply(req({ csv: stationsCsv }), ctx("stations")))).json.error?.code).toBe("organization_required");
      await prisma.organization.create({ data: { tenantId: t.id, name: "HQ", slug: uniq("o") } });
      expect((await steps()).organisation).toBe("done");

      expect((await call(apply(req({ csv: stationsCsv }), ctx("stations")))).json.data).toEqual({ create: 2, update: 0, unchanged: 0, error: 0 });
      // Same file again: nothing changes. A renamed station is an update.
      expect((await call(apply(req({ csv: stationsCsv }), ctx("stations")))).json.data).toEqual({ create: 0, update: 0, unchanged: 2, error: 0 });
      expect((await call(preview(req({ csv: "code,name\nkan-01,Zaria Rd Mega\n" }), ctx("stations")))).json.data!.summary).toEqual({ create: 0, update: 1, unchanged: 0, error: 0 });

      // Tanks: errors are listed per row and block the whole file.
      const badTanks = "station_code,tank_name,product,capacity_litres,opening_litres\nKAN-01,PMS 1,PMS,33000,12500\nKAN-09,PMS 1,PMS,33000,\nKAN-02,AGO 1,DIESEL,abc,\nKAN-01,PMS 1,PMS,33000,\nKAN-02,DPK 1,DPK,10000,20000\n";
      const p = await call(preview(req({ csv: badTanks }), ctx("tanks")));
      const rows = p.json.data!.rows as { line: number; action: string; errors: string[] }[];
      expect(rows.map((r) => [r.line, r.action])).toEqual([[2, "create"], [3, "error"], [4, "error"], [5, "error"], [6, "error"]]);
      expect(rows[1].errors[0]).toContain('No station with code "KAN-09"');
      expect(rows[2].errors).toEqual(expect.arrayContaining(["Product must be PMS, AGO, DPK or LPG.", "Capacity must be a number."]));
      expect(rows[3].errors).toEqual(["This row repeats an earlier row in the file."]);
      expect(rows[4].errors).toEqual(["Opening litres are more than the capacity."]);
      expect((await call(apply(req({ csv: badTanks }), ctx("tanks")))).json.error?.code).toBe("import_has_errors");
      expect(await prisma.tank.count({ where: { tenantId: t.id } })).toBe(0);

      const tanks = "station_code,tank_name,product,capacity_litres,opening_litres\nKAN-01,PMS 1,pms,\"33,000\",12500\nKAN-02,AGO 1,AGO,20000,\n";
      expect((await call(apply(req({ csv: tanks }), ctx("tanks")))).json.data).toMatchObject({ create: 2 });
      const pms = await prisma.tank.findFirstOrThrow({ where: { tenantId: t.id, name: "PMS 1" } });
      expect([Number(pms.capacity), Number(pms.currentLiters)]).toEqual([33000, 12500]);
      expect(await prisma.stockMovement.count({ where: { tankId: pms.id } })).toBeGreaterThan(0);

      // Fleet: transporters, then trucks and drivers that name them; drivers match on phone.
      await call(apply(req({ csv: "name,phone\nOwn fleet,08031234567\n" }), ctx("transporters")));
      expect((await call(apply(req({ csv: "plate_number,transporter,capacity_litres\nKAN-123-XY,own fleet,45000\nKAN 456 ZZ,Nobody Haulage,33000\n" }), ctx("trucks")))).json.error?.code).toBe("import_has_errors");
      expect((await call(apply(req({ csv: "plate_number,transporter,capacity_litres\nKAN-123-XY,own fleet,45000\n" }), ctx("trucks")))).json.data).toMatchObject({ create: 1 });
      expect((await call(preview(req({ csv: "plate_number,transporter,capacity_litres\nkan123xy,Own fleet,45000\n" }), ctx("trucks")))).json.data!.summary).toMatchObject({ unchanged: 1 });
      await call(apply(req({ csv: "first_name,last_name,transporter,phone,licence_expiry\nMusa,Abdullahi,Own fleet,08039876543,2027-06-30\n" }), ctx("drivers")));
      expect((await call(preview(req({ csv: "first_name,last_name,transporter,phone,licence_expiry\nMusa,Abdullahi,Own fleet,+2348039876543,2028-01-31\n" }), ctx("drivers")))).json.data!.summary).toMatchObject({ update: 1 });

      // Missing columns and unknown imports are clear errors; the template downloads.
      expect((await call(preview(req({ csv: "name\nX\n" }), ctx("stations")))).json.error?.message).toContain("Missing column: code");
      expect((await call(preview(req({ csv: "a\nb\n" }), ctx("pumps")))).status).toBe(404);
      const tpl = await template(req(), ctx("drivers"));
      expect(tpl.headers.get("content-type")).toContain("text/csv");

      // Checklist: done steps reflect the data; skipping is remembered and reversible.
      const s = await steps();
      expect([s.stations, s.tanks, s.fleet, s.pumps]).toEqual(["done", "done", "done", "todo"]);
      await call(skip(req({ step: "pumps", skipped: true })));
      expect((await steps()).pumps).toBe("skipped");
      await call(skip(req({ step: "pumps", skipped: false })));
      expect((await steps()).pumps).toBe("todo");

      // Staff need the right permission per import; only the owner changes the checklist.
      actor = { kind: "tenant", tenantId: t.id, userId: owner.id, isOwner: false, permissions: new Set([PERMISSIONS.TENANT_STATIONS_WRITE.key]), activeModules: ["STATION", "FLEET"], organizationId: null };
      expect((await call(apply(req({ csv: "name\nX\n" }), ctx("transporters")))).status).toBe(403);
      expect((await call(skip(req({ step: "pumps", skipped: true })))).status).toBe(403);
    });
  });
});
