import { randomBytes } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { findUsableSession, hashSessionToken, type StoredSession } from "@/lib/auth/session-token";
import { asPlatform, makeTenant, prisma } from "./helpers";

type Row = StoredSession & { tenantId: string | null };

describe("SEC-012 hashed sessions against Postgres", () => {
  // Other suites (retention) count sessions globally: leave none behind.
  afterEach(() => asPlatform(() => prisma.session.deleteMany({ where: { userId: { in: ["u1", "u2", "p1"] } } })));

  it("upgrades a pre-hash row in place and keeps working with the same token", async () => {
    const t = await makeTenant();
    const token = randomBytes(32).toString("base64url");
    await asPlatform(() =>
      prisma.session.create({
        data: { id: token, userId: "u1", userType: "TENANT", tenantId: t.id, expiresAt: new Date(Date.now() + 3600_000) },
      }),
    );

    const first = await asPlatform(() => findUsableSession<Row>(prisma, token));
    expect(first?.tenantId).toBe(t.id);
    const ids = await asPlatform(() => prisma.session.findMany({ where: { tenantId: t.id }, select: { id: true } }));
    expect(ids).toEqual([{ id: hashSessionToken(token) }]);

    const again = await asPlatform(() => findUsableSession(prisma, token));
    expect(again?.id).toBe(hashSessionToken(token));
  });

  it("survives parallel first use of a pre-hash token", async () => {
    const token = randomBytes(32).toString("base64url");
    await asPlatform(() =>
      prisma.session.create({ data: { id: token, userId: "u2", userType: "CLIENT", expiresAt: new Date(Date.now() + 3600_000) } }),
    );
    const results = await asPlatform(() => Promise.all([1, 2, 3].map(() => findUsableSession(prisma, token))));
    expect(results.filter(Boolean).length).toBeGreaterThanOrEqual(1);
    const stored = await asPlatform(() => prisma.session.findUnique({ where: { id: hashSessionToken(token) } }));
    expect(stored).not.toBeNull();
  });

  it("revokes an idle platform session", async () => {
    const token = randomBytes(32).toString("base64url");
    const id = hashSessionToken(token);
    await asPlatform(() =>
      prisma.session.create({
        data: { id, userId: "p1", userType: "PLATFORM", expiresAt: new Date(Date.now() + 3600_000), lastSeenAt: new Date(Date.now() - 30 * 60_000) },
      }),
    );
    expect(await asPlatform(() => findUsableSession(prisma, token))).toBeNull();
    const stored = await asPlatform(() => prisma.session.findUnique({ where: { id } }));
    expect(stored?.revokedAt).not.toBeNull();
  });
});
