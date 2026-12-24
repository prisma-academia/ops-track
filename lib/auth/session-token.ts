import { createHash } from "node:crypto";

/**
 * SEC-012: session tokens, cookie names and validity rules. Dependency-free so
 * both the auth guards (`session.ts`) and the tenant-context resolver (which
 * must not import `session.ts`: import cycle through the DB client) share one
 * implementation.
 *
 * - The database stores only `h:<sha256(token)>`. A leaked sessions table
 *   (backup, replica, SQL bug) holds no usable logins.
 * - Rows created before hashing hold the raw token. They are re-keyed to the
 *   hash on first use. That fallback accepts only real tokens (43 base64url
 *   characters), so a stored hash can never be replayed as a token.
 *   Remove LEGACY_TOKEN after every pre-hash session has expired (12 h TTL).
 */

export type SessionKind = "PLATFORM" | "TENANT" | "CLIENT" | "TRANSPORTER";

const HASH_PREFIX = "h:";
const LEGACY_TOKEN = /^[A-Za-z0-9_-]{43}$/;

export function hashSessionToken(token: string): string {
  return HASH_PREFIX + createHash("sha256").update(token).digest("hex");
}

/** True when a presented token may be a pre-hash session id. */
export function isLegacyTokenShape(token: string): boolean {
  return LEGACY_TOKEN.test(token);
}

/**
 * Cookie names. Production uses the `__Host-` prefix (browser-enforced: Secure,
 * Path=/, no Domain, so no subdomain can set or read it). Development keeps the
 * old names because `__Host-` needs HTTPS. Readers accept both during the move.
 */
const NAMES: Record<SessionKind, { host: string; legacy: string }> = {
  PLATFORM: { host: "__Host-mt-platform", legacy: "__mt-platform-session" },
  TENANT: { host: "__Host-mt-tenant", legacy: "__mt-tenant-session" },
  CLIENT: { host: "__Host-mt-client", legacy: "__mt-client-session" },
  // FLT-012: transporter portal logins.
  TRANSPORTER: { host: "__Host-mt-transporter", legacy: "__mt-transporter-session" },
};

const isProduction = () => process.env.NODE_ENV === "production";

/** The name new session cookies are written under. */
export function sessionCookieName(kind: SessionKind): string {
  return isProduction() ? NAMES[kind].host : NAMES[kind].legacy;
}

/** Every name a session cookie of this kind may arrive under, preferred first. */
export function sessionCookieNames(kind: SessionKind): string[] {
  return isProduction() ? [NAMES[kind].host, NAMES[kind].legacy] : [NAMES[kind].legacy];
}

/** All session cookie names (for clearing and for credential fingerprints). */
export const ALL_SESSION_COOKIE_NAMES: string[] = Object.values(NAMES).flatMap((n) => [n.host, n.legacy]);

/** Absolute lifetime from sign-in. The platform console is shorter (`22`: 8 hours). */
export const ABSOLUTE_TTL_MS: Record<SessionKind, number> = {
  PLATFORM: 8 * 3600_000,
  TENANT: 12 * 3600_000,
  CLIENT: 12 * 3600_000,
  TRANSPORTER: 12 * 3600_000,
};

/**
 * Idle limits: a session unused for longer is refused and revoked. The
 * platform console is strict (`22`: 15 minutes); tenant and client sessions
 * rely on the 12-hour absolute expiry.
 */
export const IDLE_LIMIT_MS: Record<SessionKind, number | null> = {
  PLATFORM: 15 * 60_000,
  TENANT: null,
  CLIENT: null,
  TRANSPORTER: null,
};

/** How stale `lastSeenAt` may get before a request refreshes it (limits writes). */
export const TOUCH_AFTER_MS: Record<SessionKind, number> = {
  PLATFORM: 60_000,
  TENANT: 5 * 60_000,
  CLIENT: 5 * 60_000,
  TRANSPORTER: 5 * 60_000,
};

export type StoredSession = {
  id: string;
  userType: SessionKind;
  issuedAt: Date;
  expiresAt: Date;
  revokedAt: Date | null;
  lastSeenAt: Date | null;
  /** ID-004: a per-session idle limit (kiosk sessions); overrides the user type default. */
  idleLimitSec?: number | null;
};

export type SessionVerdict = { ok: true; touch: boolean } | { ok: false; reason: "revoked" | "expired" | "idle" };

/** Pure validity check for a stored session at `now`. */
export function judgeSession(s: StoredSession, now: number = Date.now()): SessionVerdict {
  if (s.revokedAt) return { ok: false, reason: "revoked" };
  if (s.expiresAt.getTime() <= now) return { ok: false, reason: "expired" };
  const lastSeen = (s.lastSeenAt ?? s.issuedAt).getTime();
  const idle = s.idleLimitSec != null && s.idleLimitSec > 0 ? s.idleLimitSec * 1000 : IDLE_LIMIT_MS[s.userType];
  if (idle !== null && now - lastSeen > idle) return { ok: false, reason: "idle" };
  // Touch often enough that the idle limit is measured to about a fifth of itself.
  const touchAfter = idle !== null ? Math.min(TOUCH_AFTER_MS[s.userType], Math.floor(idle / 5)) : TOUCH_AFTER_MS[s.userType];
  return { ok: true, touch: now - lastSeen > touchAfter };
}

type SessionDb = {
  session: {
    findUnique(args: { where: { id: string } }): PromiseLike<(StoredSession & Record<string, unknown>) | null>;
    updateMany(args: { where: { id: string; revokedAt?: null }; data: { id?: string; revokedAt?: Date; lastSeenAt?: Date } }): PromiseLike<unknown>;
  };
};

/**
 * Find the usable session for a presented token, upgrading a pre-hash row and
 * applying expiry, revocation and the idle limit. Returns the stored row (its
 * `id` is the hash) or null.
 */
export async function findUsableSession<T extends StoredSession>(db: SessionDb, token: string | null | undefined, now: number = Date.now()): Promise<T | null> {
  if (!token) return null;
  const hashed = hashSessionToken(token);
  let row = (await db.session.findUnique({ where: { id: hashed } })) as T | null;
  if (!row && isLegacyTokenShape(token)) {
    const legacy = (await db.session.findUnique({ where: { id: token } })) as T | null;
    if (legacy) {
      // updateMany: a parallel request may already have re-keyed it (no throw).
      await db.session.updateMany({ where: { id: token }, data: { id: hashed } });
      row = { ...legacy, id: hashed };
    } else {
      // A parallel request may have re-keyed it between our two lookups.
      row = (await db.session.findUnique({ where: { id: hashed } })) as T | null;
    }
  }
  if (!row) return null;
  const verdict = judgeSession(row, now);
  if (!verdict.ok) {
    if (verdict.reason === "idle") await db.session.updateMany({ where: { id: row.id, revokedAt: null }, data: { revokedAt: new Date(now) } });
    return null;
  }
  if (verdict.touch) await db.session.updateMany({ where: { id: row.id, revokedAt: null }, data: { lastSeenAt: new Date(now) } });
  return row;
}
