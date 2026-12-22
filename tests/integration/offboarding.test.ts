import { beforeEach, describe, expect, it, vi } from "vitest";

const actor = { userId: "", isSuperAdmin: true, permissions: new Set<string>() };
vi.mock("@/lib/api/csrf-guard", () => ({ requireCsrf: vi.fn(async () => undefined) }));
vi.mock("@/lib/auth/step-up", () => ({ requirePlatformStepUp: vi.fn(async () => undefined) }));
vi.mock("@/lib/auth/guards", async (orig) => ({
  ...(await orig<typeof import("@/lib/auth/guards")>()),
  requirePlatformActor: vi.fn(async () => actor),
}));

import { DELETE, PATCH } from "@/app/api/platform/users/[id]/route";
import { cutAccess } from "@/lib/auth/offboard";
import { asPlatform, makeTenant, prisma, uniq } from "./helpers";

const call = (fn: (r: Request, c: { params: Promise<{ id: string }> }) => Promise<Response>, id: string, body?: unknown) =>
  asPlatform(() =>
    fn(new Request(`http://admin.example.com/api/platform/users/${id}`, { method: "POST", body: body ? JSON.stringify(body) : undefined }), {
      params: Promise.resolve({ id }),
    }),
  );
const staff = (isSuperAdmin = false) =>
  asPlatform(() => prisma.platformUser.create({ data: { email: `${uniq("s")}@example.com`, passwordHash: "x", isSuperAdmin } }));
const liveSessions = (userId: string) => asPlatform(() => prisma.session.count({ where: { userId, revokedAt: null } }));

beforeEach(async () => {
  actor.userId = (await staff(true)).id;
});

describe("ID-006 offboarding", () => {
  it("deactivates platform staff: sessions and reset links go, the account stays", async () => {
    const s = await staff();
    await asPlatform(async () => {
      await prisma.session.create({ data: { id: uniq("h:"), userId: s.id, userType: "PLATFORM", expiresAt: new Date(Date.now() + 3_600_000) } });
      await prisma.passwordResetToken.create({ data: { userType: "PLATFORM", userId: s.id, tokenHash: uniq("r"), expiresAt: new Date(Date.now() + 3_600_000) } as never });
    });

    const res = await call(DELETE, s.id);
    expect(res.status).toBe(200);
    expect(await liveSessions(s.id)).toBe(0);
    expect(await asPlatform(() => prisma.passwordResetToken.count({ where: { userId: s.id } }))).toBe(0);
    expect((await asPlatform(() => prisma.platformUser.findUniqueOrThrow({ where: { id: s.id } }))).status).toBe("SUSPENDED");

    expect((await call(DELETE, s.id)).status).toBe(409);
    const back = await call(PATCH, s.id, { status: "ACTIVE" });
    expect(back.status).toBe(200);
    expect(await asPlatform(() => prisma.platformUser.findUniqueOrThrow({ where: { id: s.id } }))).toMatchObject({ status: "ACTIVE", mustChangePassword: true });
    // Shared test database: leave no revoked session for the retention suite to count.
    await asPlatform(() => prisma.session.deleteMany({ where: { userId: s.id } }));
  });

  it("refuses yourself and the last active super admin", async () => {
    expect((await call(DELETE, actor.userId)).status).toBe(409);
    // The target is the only active super admin (the mocked actor's own row is suspended).
    const target = (await staff(true)).id;
    const others = await asPlatform(() => prisma.platformUser.findMany({ where: { isSuperAdmin: true, status: "ACTIVE", id: { not: target } }, select: { id: true } }));
    const ids = others.map((o) => o.id);
    await asPlatform(() => prisma.platformUser.updateMany({ where: { id: { in: ids } }, data: { status: "SUSPENDED" } }));
    try {
      const res = await call(DELETE, target);
      expect(res.status).toBe(409);
      expect(((await res.json()) as { error: { code: string } }).error.code).toBe("last_super_admin");
    } finally {
      await asPlatform(() => prisma.platformUser.updateMany({ where: { id: { in: ids } }, data: { status: "ACTIVE" } }));
    }
  });

  it("cuts a tenant user's unused hand-off codes too", async () => {
    const t = await makeTenant();
    const userId = uniq("u");
    await asPlatform(() =>
      prisma.handoffCode.createMany({
        data: [
          { id: uniq("hc"), tenantId: t.id, userId, userType: "TENANT", uaHash: "x", expiresAt: new Date(Date.now() + 60_000) },
          { id: uniq("hc"), tenantId: t.id, userId, userType: "TENANT", uaHash: "x", expiresAt: new Date(Date.now() + 60_000), usedAt: new Date() },
        ],
      }),
    );
    expect(await asPlatform(() => cutAccess("TENANT", userId))).toMatchObject({ handoffCodes: 1 });
  });
});
