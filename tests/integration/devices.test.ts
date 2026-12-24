import { afterAll, describe, expect, it, vi } from "vitest";

let actor: { kind: "tenant"; tenantId: string; userId: string; isOwner: boolean; permissions: Set<string>; activeModules: ("STATION" | "FLEET")[]; organizationId: null } | null = null;
vi.mock("@/lib/api/csrf-guard", () => ({ requireCsrf: vi.fn(async () => undefined) }));
vi.mock("@/lib/auth/guards", async (orig) => ({ ...(await orig<typeof import("@/lib/auth/guards")>()), requireTenantActor: vi.fn(async () => actor) }));

import { POST as refresh } from "@/app/api/auth/refresh/route";
import { GET as myDevices } from "@/app/api/tenant/devices/route";
import { DELETE as signOut } from "@/app/api/tenant/devices/[id]/route";
import { enrolDevice, issueRefreshToken } from "@/lib/auth/devices";
import { insertSession } from "@/lib/auth/session";
import { findUsableSession } from "@/lib/auth/session-token";
import { runWithContext } from "@/lib/db/tenant-context";
import { asPlatform, makeTenant, prisma, uniq } from "./helpers";

type Json = { data: Record<string, unknown> | null; error: { code: string } | null };
const post = (body: unknown) => new Request("http://api.opstrack.test/api/v1/auth/refresh", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const call = async (r: Promise<Response> | Response) => { const res = await r; return { status: res.status, json: (await res.json()) as Json }; };
const users: string[] = [];

describe("ID-003 devices and rotating refresh tokens", () => {
  // Other suites count sessions globally: leave none behind.
  afterAll(() => asPlatform(() => prisma.session.deleteMany({ where: { userId: { in: users } } })));

  it("rotates refresh tokens, revokes the device on reuse, and lets users sign devices out", async () => {
    const t = await makeTenant("Devices Fuels");
    await runWithContext({ mode: "tenant-admin", tenantId: t.id }, async () => {
      const ada = await prisma.tenantUser.create({ data: { tenantId: t.id, email: `${uniq("a")}@example.com`, passwordHash: "x" } as never });
      const owner = await prisma.tenantUser.create({ data: { tenantId: t.id, email: `${uniq("o")}@example.com`, passwordHash: "x", isOwner: true } as never });
      users.push(ada.id, owner.id);

      // Sign-in on the phone (what /api/auth/login does with a device).
      const device = await enrolDevice({ userId: ada.id, userType: "TENANT", tenantId: t.id, device: { installId: "install-0001-phone", name: "Ada's phone", platform: "ANDROID", appVersion: "2.4.0" }, ip: "203.0.113.7" });
      const first = await insertSession({ userId: ada.id, userType: "TENANT", tenantId: t.id, scope: "FULL", deviceId: device.id });
      const { refreshToken: r1 } = await issueRefreshToken(device.id);

      // Refresh: a new session and a new refresh token; the old refresh token is spent.
      const a = await call(refresh(post({ refreshToken: r1 })));
      expect(a.status).toBe(200);
      const r2 = a.json.data!.refreshToken as string;
      expect(r2).not.toBe(r1);
      expect(await findUsableSession(prisma, a.json.data!.token as string)).not.toBeNull();

      // Rotation continues.
      const b = await call(refresh(post({ refreshToken: r2 })));
      expect(b.status).toBe(200);

      // r1 presented again: someone else has a copy. Everything on the device ends.
      expect((await call(refresh(post({ refreshToken: r1 })))).json.error?.code).toBe("refresh_reused");
      expect(await findUsableSession(prisma, first.token)).toBeNull();
      expect(await findUsableSession(prisma, b.json.data!.token as string)).toBeNull();
      expect((await call(refresh(post({ refreshToken: b.json.data!.refreshToken as string })))).json.error?.code).toBe("invalid_refresh");
      expect((await call(refresh(post({ refreshToken: "x".repeat(43) })))).json.error?.code).toBe("invalid_refresh");

      // Signing in again with the password re-enrols the same install.
      const again = await enrolDevice({ userId: ada.id, userType: "TENANT", tenantId: t.id, device: { installId: "install-0001-phone", platform: "ANDROID" } });
      expect(again.id).toBe(device.id);
      expect(again.revokedAt).toBeNull();
      const s2 = await insertSession({ userId: ada.id, userType: "TENANT", tenantId: t.id, scope: "FULL", deviceId: again.id });
      const { refreshToken: r3 } = await issueRefreshToken(again.id);

      // Ada sees her device and signs it out; its session and refresh token stop working.
      actor = { kind: "tenant", tenantId: t.id, userId: ada.id, isOwner: false, permissions: new Set(), activeModules: ["STATION"], organizationId: null };
      const list = (await call(myDevices(new Request("http://x.opstrack.test/x")))).json.data!.devices as { id: string; name: string | null }[];
      expect(list.map((d) => d.name)).toEqual(["Ada's phone"]);
      expect((await call(myDevices(new Request(`http://x.opstrack.test/x?userId=${owner.id}`)))).status).toBe(403);
      expect((await call(signOut(new Request("http://x.opstrack.test/x", { method: "DELETE" }), { params: Promise.resolve({ id: device.id }) }))).json.data).toEqual({ revoked: true });
      expect(await findUsableSession(prisma, s2.token)).toBeNull();
      expect((await call(refresh(post({ refreshToken: r3 })))).json.error?.code).toBe("invalid_refresh");

      // A suspended account can't refresh, and its device is ended.
      const d2 = await enrolDevice({ userId: ada.id, userType: "TENANT", tenantId: t.id, device: { installId: "install-0002-tablet", platform: "IOS" } });
      const { refreshToken: r4 } = await issueRefreshToken(d2.id);
      await prisma.tenantUser.update({ where: { id: ada.id }, data: { status: "SUSPENDED" } as never });
      expect((await call(refresh(post({ refreshToken: r4 })))).json.error?.code).toBe("invalid_refresh");
      expect((await prisma.device.findUniqueOrThrow({ where: { id: d2.id } })).revokedAt).not.toBeNull();

      // The owner can see staff devices; other staff can't sign out someone else's.
      actor = { kind: "tenant", tenantId: t.id, userId: owner.id, isOwner: true, permissions: new Set(), activeModules: ["STATION"], organizationId: null };
      expect((await call(myDevices(new Request(`http://x.opstrack.test/x?userId=${ada.id}`)))).status).toBe(200);
      const d3 = await enrolDevice({ userId: owner.id, userType: "TENANT", tenantId: t.id, device: { installId: "install-0003-owner", platform: "IOS" } });
      actor = { kind: "tenant", tenantId: t.id, userId: ada.id, isOwner: false, permissions: new Set(), activeModules: ["STATION"], organizationId: null };
      expect((await call(signOut(new Request("http://x.opstrack.test/x", { method: "DELETE" }), { params: Promise.resolve({ id: d3.id }) }))).status).toBe(404);
    });
  });
});
