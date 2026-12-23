import { afterAll, describe, expect, it, vi } from "vitest";

let actor: { kind: "tenant"; tenantId: string; userId: string; isOwner: boolean; permissions: Set<string>; activeModules: ("STATION" | "FLEET")[]; organizationId: null } | null = null;
vi.mock("@/lib/api/csrf-guard", () => ({ requireCsrf: vi.fn(async () => undefined) }));
vi.mock("@/lib/auth/guards", async (orig) => ({ ...(await orig<typeof import("@/lib/auth/guards")>()), requireTenantActor: vi.fn(async () => actor) }));

import { POST as enrol } from "@/app/api/tenant/kiosks/route";
import { DELETE as retire } from "@/app/api/tenant/kiosks/[id]/route";
import { PUT as setPin } from "@/app/api/tenant/kiosks/[id]/pins/route";
import { GET as roster } from "@/app/api/auth/kiosk/route";
import { POST as switchUser } from "@/app/api/auth/kiosk/switch/route";
import { POST as lock } from "@/app/api/auth/kiosk/lock/route";
import { findUsableSession } from "@/lib/auth/session-token";
import { PERMISSIONS } from "@/lib/auth/guards";
import { runWithContext } from "@/lib/db/tenant-context";
import { asPlatform, makeTenant, prisma, uniq } from "./helpers";

type Json = { data: Record<string, unknown> | null; error: { code: string } | null };
const call = async (r: Promise<Response> | Response) => { const res = await r; return { status: res.status, json: (await res.json()) as Json }; };
const tenantReq = (method: string, body?: unknown) => new Request("http://x.opstrack.test/x", { method, headers: { "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
const kioskReq = (key: string, method = "GET", body?: unknown) => new Request("http://api.opstrack.test/api/v1/auth/kiosk", { method, headers: { "content-type": "application/json", "x-kiosk-key": key }, ...(body ? { body: JSON.stringify(body) } : {}) });
const users: string[] = [];

describe("ID-004 station kiosk mode", () => {
  afterAll(() => asPlatform(() => prisma.session.deleteMany({ where: { userId: { in: users } } })));

  it("enrols a phone, switches staff by PIN, locks out guessing, and retires the kiosk", async () => {
    const t = await makeTenant("Kiosk Fuels");
    await runWithContext({ mode: "tenant-admin", tenantId: t.id }, async () => {
      const org = await prisma.organization.create({ data: { tenantId: t.id, name: "HQ", slug: uniq("o") } });
      const st = await prisma.station.create({ data: { tenantId: t.id, organizationId: org.id, code: uniq("S"), name: "Zaria Rd" } });
      const other = await prisma.station.create({ data: { tenantId: t.id, organizationId: org.id, code: uniq("S"), name: "Jos Rd" } });
      const manager = await prisma.tenantUser.create({ data: { tenantId: t.id, email: `${uniq("m")}@example.com`, passwordHash: "x", firstName: "Hauwa", stations: { connect: [{ id: st.id }] } } as never });
      const musa = await prisma.tenantUser.create({ data: { tenantId: t.id, email: `${uniq("a")}@example.com`, passwordHash: "x", firstName: "Musa", stations: { connect: [{ id: st.id }] } } as never });
      const bola = await prisma.tenantUser.create({ data: { tenantId: t.id, email: `${uniq("b")}@example.com`, passwordHash: "x", firstName: "Bola", stations: { connect: [{ id: st.id }] } } as never });
      const elsewhere = await prisma.tenantUser.create({ data: { tenantId: t.id, email: `${uniq("e")}@example.com`, passwordHash: "x", firstName: "Ade", stations: { connect: [{ id: other.id }] } } as never });
      users.push(manager.id, musa.id, bola.id, elsewhere.id);
      actor = { kind: "tenant", tenantId: t.id, userId: manager.id, isOwner: false, permissions: new Set([PERMISSIONS.TENANT_STATION_USERS_WRITE.key, PERMISSIONS.TENANT_STATION_USERS_READ.key]), activeModules: ["STATION"], organizationId: null };

      const e = await call(enrol(tenantReq("POST", { stationId: st.id, device: { installId: "kiosk-install-01", platform: "ANDROID" } })));
      expect(e.status).toBe(201);
      const { kioskId, kioskKey } = e.json.data as { kioskId: string; kioskKey: string };
      const ctx = { params: Promise.resolve({ id: kioskId }) };

      // PINs: shape, weak ones, staff of this station only.
      expect((await call(setPin(tenantReq("PUT", { userId: musa.id, pin: "12a4" }), ctx))).json.error?.code).toBe("validation_error");
      expect((await call(setPin(tenantReq("PUT", { userId: musa.id, pin: "1234" }), ctx))).json.error?.code).toBe("validation_error");
      expect((await call(setPin(tenantReq("PUT", { userId: elsewhere.id, pin: "4826" }), ctx))).status).toBe(404);
      expect((await call(setPin(tenantReq("PUT", { userId: musa.id, pin: "4826" }), ctx))).json.data).toEqual({ set: true });
      expect((await call(setPin(tenantReq("PUT", { userId: bola.id, pin: "73915" }), ctx))).json.data).toEqual({ set: true });

      // The kiosk's picker shows names only; a wrong key gets nothing.
      const r = await call(roster(kioskReq(kioskKey)));
      expect((r.json.data!.people as { name: string }[]).map((p) => p.name)).toEqual(["Bola", "Musa"]);
      expect((await call(roster(kioskReq("not-a-key")))).json.error?.code).toBe("invalid_kiosk");

      // Musa signs in; Bola switching in ends Musa's session.
      const m = await call(switchUser(kioskReq(kioskKey, "POST", { userId: musa.id, pin: "4826" })));
      expect(m.status).toBe(200);
      const musaToken = m.json.data!.token as string;
      expect(new Date(m.json.data!.expiresAt as string).getTime() - Date.now()).toBeLessThanOrEqual(2 * 3600_000 + 5000);
      expect((await prisma.device.findUniqueOrThrow({ where: { id: kioskId } })).currentUserId).toBe(musa.id);
      const b = await call(switchUser(kioskReq(kioskKey, "POST", { userId: bola.id, pin: "73915" })));
      expect(b.status).toBe(200);
      expect(await findUsableSession(prisma, musaToken)).toBeNull();
      expect(await findUsableSession(prisma, b.json.data!.token as string)).not.toBeNull();

      // Guessing Musa's PIN: four wrong, the fifth locks him out on this kiosk even with the right PIN.
      for (let i = 0; i < 4; i++) expect((await call(switchUser(kioskReq(kioskKey, "POST", { userId: musa.id, pin: "9999" })))).json.error?.code).toBe("invalid_pin");
      expect((await call(switchUser(kioskReq(kioskKey, "POST", { userId: musa.id, pin: "9999" })))).json.error?.code).toBe("kiosk_pin_locked");
      expect((await call(switchUser(kioskReq(kioskKey, "POST", { userId: musa.id, pin: "4826" })))).json.error?.code).toBe("kiosk_pin_locked");
      // Bola is unaffected; a manager resetting Musa's PIN clears his lock.
      await call(setPin(tenantReq("PUT", { userId: musa.id, pin: "5038" }), ctx));
      expect((await call(switchUser(kioskReq(kioskKey, "POST", { userId: musa.id, pin: "5038" })))).status).toBe(200);
      // Someone without a PIN here gets the same answer as a wrong PIN.
      expect((await call(switchUser(kioskReq(kioskKey, "POST", { userId: elsewhere.id, pin: "4826" })))).json.error?.code).toBe("invalid_pin");

      // Staff can set their own PIN without the manager permission, but not someone else's.
      actor = { kind: "tenant", tenantId: t.id, userId: bola.id, isOwner: false, permissions: new Set(), activeModules: ["STATION"], organizationId: null };
      expect((await call(setPin(tenantReq("PUT", { userId: bola.id, pin: "60417" }), ctx))).json.data).toEqual({ set: true });
      expect((await call(setPin(tenantReq("PUT", { userId: musa.id, pin: "60417" }), ctx))).status).toBe(403);

      // Lock: nobody is signed in. Retire: the key stops working.
      const musaNow = (await prisma.session.findFirstOrThrow({ where: { userId: musa.id, deviceId: kioskId, revokedAt: null } })).id;
      expect((await call(lock(kioskReq(kioskKey, "POST")))).json.data).toEqual({ locked: true });
      expect((await prisma.session.findUniqueOrThrow({ where: { id: musaNow } })).revokedAt).not.toBeNull();
      expect((await prisma.device.findUniqueOrThrow({ where: { id: kioskId } })).currentUserId).toBeNull();
      actor = { kind: "tenant", tenantId: t.id, userId: manager.id, isOwner: false, permissions: new Set([PERMISSIONS.TENANT_STATION_USERS_WRITE.key]), activeModules: ["STATION"], organizationId: null };
      expect((await call(retire(tenantReq("DELETE"), ctx))).json.data).toEqual({ retired: true });
      expect((await call(switchUser(kioskReq(kioskKey, "POST", { userId: bola.id, pin: "60417" })))).json.error?.code).toBe("invalid_kiosk");
    });
  });
});
