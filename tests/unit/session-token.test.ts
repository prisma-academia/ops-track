import { randomBytes } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ABSOLUTE_TTL_MS,
  findUsableSession,
  hashSessionToken,
  isLegacyTokenShape,
  judgeSession,
  sessionCookieName,
  sessionCookieNames,
  type StoredSession,
} from "@/lib/auth/session-token";

const NOW = Date.parse("2026-12-22T12:00:00Z");
const ago = (ms: number) => new Date(NOW - ms);
const row = (over: Partial<StoredSession> = {}): StoredSession => ({
  id: "h:x",
  userType: "TENANT",
  issuedAt: ago(60_000),
  expiresAt: new Date(NOW + 3600_000),
  revokedAt: null,
  lastSeenAt: null,
  ...over,
});

/** In-memory stand-in for prisma.session with the calls findUsableSession makes. */
function fakeDb(rows: StoredSession[]) {
  const byId = new Map(rows.map((r) => [r.id, { ...r }]));
  return {
    byId,
    session: {
      async findUnique({ where }: { where: { id: string } }) {
        return byId.get(where.id) ?? null;
      },
      async updateMany({ where, data }: { where: { id: string; revokedAt?: null }; data: Partial<StoredSession> }) {
        const r = byId.get(where.id);
        if (!r || (where.revokedAt === null && r.revokedAt)) return { count: 0 };
        byId.delete(where.id);
        byId.set(data.id ?? where.id, { ...r, ...data });
        return { count: 1 };
      },
    },
  };
}

afterEach(() => vi.unstubAllEnvs());

describe("SEC-012 session tokens", () => {
  it("stores a prefixed hash, never the token", () => {
    const token = randomBytes(32).toString("base64url");
    const h = hashSessionToken(token);
    expect(h).toMatch(/^h:[0-9a-f]{64}$/);
    expect(h).not.toContain(token);
    expect(hashSessionToken(token)).toBe(h);
    expect(isLegacyTokenShape(token)).toBe(true);
    expect(isLegacyTokenShape(h)).toBe(false);
  });

  it("uses __Host- cookie names in production and accepts the old ones", () => {
    vi.stubEnv("NODE_ENV", "production");
    expect(sessionCookieName("PLATFORM")).toBe("__Host-mt-platform");
    expect(sessionCookieNames("TENANT")).toEqual(["__Host-mt-tenant", "__mt-tenant-session"]);
    vi.stubEnv("NODE_ENV", "development");
    expect(sessionCookieName("CLIENT")).toBe("__mt-client-session");
    expect(sessionCookieNames("CLIENT")).toEqual(["__mt-client-session"]);
  });

  it("judges revocation, expiry, idle time and when to refresh lastSeenAt", () => {
    expect(judgeSession(row({ revokedAt: ago(1) }), NOW)).toEqual({ ok: false, reason: "revoked" });
    expect(judgeSession(row({ expiresAt: ago(1) }), NOW)).toEqual({ ok: false, reason: "expired" });
    // Platform console: 15 minutes idle.
    expect(judgeSession(row({ userType: "PLATFORM", lastSeenAt: ago(16 * 60_000) }), NOW)).toEqual({ ok: false, reason: "idle" });
    expect(judgeSession(row({ userType: "PLATFORM", lastSeenAt: ago(30_000) }), NOW)).toEqual({ ok: true, touch: false });
    expect(judgeSession(row({ userType: "PLATFORM", lastSeenAt: ago(2 * 60_000) }), NOW)).toEqual({ ok: true, touch: true });
    // Tenant sessions have no idle limit, only the absolute expiry.
    expect(judgeSession(row({ lastSeenAt: ago(3 * 3600_000) }), NOW)).toEqual({ ok: true, touch: true });
    expect(ABSOLUTE_TTL_MS.PLATFORM).toBeLessThan(ABSOLUTE_TTL_MS.TENANT);
  });

  it("re-keys a pre-hash session on first use and refuses a replayed hash", async () => {
    const token = randomBytes(32).toString("base64url");
    const db = fakeDb([row({ id: token, lastSeenAt: ago(10 * 60_000) })]);
    const found = await findUsableSession(db, token, NOW);
    expect(found?.id).toBe(hashSessionToken(token));
    expect(db.byId.has(token)).toBe(false);
    expect(db.byId.get(hashSessionToken(token))?.lastSeenAt?.getTime()).toBe(NOW);
    // The stored id is not a credential.
    expect(await findUsableSession(db, hashSessionToken(token), NOW)).toBeNull();
    // Short or odd tokens never hit the legacy lookup.
    const short = fakeDb([row({ id: "abc" })]);
    expect(await findUsableSession(short, "abc", NOW)).toBeNull();
  });

  it("revokes a platform session that went idle", async () => {
    const token = randomBytes(32).toString("base64url");
    const db = fakeDb([row({ id: hashSessionToken(token), userType: "PLATFORM", lastSeenAt: ago(20 * 60_000) })]);
    expect(await findUsableSession(db, token, NOW)).toBeNull();
    expect(db.byId.get(hashSessionToken(token))?.revokedAt?.getTime()).toBe(NOW);
  });
});
