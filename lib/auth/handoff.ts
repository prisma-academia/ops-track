import { createHash, randomBytes } from "node:crypto";
import { hashSessionToken } from "@/lib/auth/session-token";

/**
 * DOM-005: cross-host sign-in hand-off (`22` §1). The host that signed the
 * user in (today: self-serve sign-up on app.) mints a code; the tenant host
 * exchanges it for its own host-only session.
 *
 * - 256-bit random, stored only as a hash, valid 60 s, single use (an atomic
 *   claim, so two tabs cannot both redeem it).
 * - Bound to the tenant and to the minting browser's user agent. A link
 *   forwarded to another browser does not sign that browser in, which also
 *   blunts login-CSRF with a code minted for someone else's account.
 * - Travels in the URL fragment (#code=), so it never reaches server logs or
 *   Referer headers; the page strips it before redeeming.
 */
export const HANDOFF_TTL_MS = 60_000;

const uaHash = (ua: string | null | undefined) => (ua ? createHash("sha256").update(ua).digest("hex") : null);

type HandoffUserType = "TENANT" | "CLIENT";

type HandoffDb = {
  handoffCode: {
    create(args: { data: { id: string; tenantId: string; userId: string; userType: HandoffUserType; uaHash: string | null; expiresAt: Date; impersonationId?: string | null } }): PromiseLike<unknown>;
    updateMany(args: { where: { id: string; tenantId: string; usedAt: null; expiresAt: { gt: Date } }; data: { usedAt: Date } }): PromiseLike<{ count: number }>;
    findUnique(args: { where: { id: string } }): PromiseLike<{ userId: string; userType: string; uaHash: string | null; impersonationId?: string | null } | null>;
  };
};

export async function mintHandoff(
  db: HandoffDb,
  input: { tenantId: string; userId: string; userType: HandoffUserType; userAgent: string | null | undefined; /** ID-008: the support session this code opens. */ impersonationId?: string | null },
  now: Date = new Date(),
): Promise<string> {
  const code = randomBytes(32).toString("base64url");
  await db.handoffCode.create({
    data: {
      id: hashSessionToken(code),
      tenantId: input.tenantId,
      userId: input.userId,
      userType: input.userType,
      uaHash: uaHash(input.userAgent),
      expiresAt: new Date(now.getTime() + HANDOFF_TTL_MS),
      ...(input.impersonationId ? { impersonationId: input.impersonationId } : {}),
    },
  });
  return code;
}

export type HandoffResult = { ok: true; userId: string; userType: HandoffUserType; impersonationId: string | null } | { ok: false; reason: "invalid" | "other_browser" };

/** Claim a code for this tenant. Any failure burns nothing but the claimed code itself. */
export async function redeemHandoff(
  db: HandoffDb,
  code: string,
  input: { tenantId: string; userAgent: string | null | undefined },
  now: Date = new Date(),
): Promise<HandoffResult> {
  if (!/^[A-Za-z0-9_-]{43}$/.test(code)) return { ok: false, reason: "invalid" };
  const id = hashSessionToken(code);
  const claimed = await db.handoffCode.updateMany({
    where: { id, tenantId: input.tenantId, usedAt: null, expiresAt: { gt: now } },
    data: { usedAt: now },
  });
  if (claimed.count !== 1) return { ok: false, reason: "invalid" };
  const row = await db.handoffCode.findUnique({ where: { id } });
  if (!row) return { ok: false, reason: "invalid" };
  if (row.uaHash && row.uaHash !== uaHash(input.userAgent)) return { ok: false, reason: "other_browser" };
  return { ok: true, userId: row.userId, userType: row.userType as HandoffUserType, impersonationId: row.impersonationId ?? null };
}
