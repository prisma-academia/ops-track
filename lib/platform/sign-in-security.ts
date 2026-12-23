import crypto from "node:crypto";
import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { getSession, readSessionToken } from "@/lib/auth/session";
import { maskEmail } from "@/lib/shared/mask";

/**
 * CON-012: the sign-in side of Security & audit (`22` §2.2): failed sign-ins,
 * accounts locked out right now, and the console staff's own live sessions
 * (with revoke). Platform context. Customer e-mails are masked (`22` §2.4);
 * staff e-mails are shown in full.
 */

/** LoginAttempt.identifier is "email" (platform) or "slug:email" (workspace staff and customers). */
function describeIdentifier(identifier: string, scope: string): { workspace: string | null; who: string } {
  if (scope === "platform") return { workspace: null, who: identifier };
  const i = identifier.indexOf(":");
  if (i < 0) return { workspace: null, who: maskEmail(identifier) };
  return { workspace: identifier.slice(0, i), who: maskEmail(identifier.slice(i + 1)) };
}

/** The id of the console session making this request (to mark and protect "this session"). */
export async function currentPlatformSessionId(): Promise<string | null> {
  const s = await getSession(await readSessionToken("PLATFORM"));
  return s && s.userType === "PLATFORM" ? s.id : null;
}

const SCOPE_LABEL: Record<string, string> = { platform: "Console staff", "tenant-admin": "Workspace staff", "tenant-client": "Customer portal" };

/** Failed sign-ins in the window, grouped by account, worst first. */
export async function failedSignIns(opts: { hours?: number; now?: Date; limit?: number } = {}) {
  const now = opts.now ?? new Date();
  const hours = Math.min(Math.max(opts.hours ?? 24, 1), 24 * 30);
  const since = new Date(now.getTime() - hours * 3_600_000);
  const [groups, byScope, ips] = await Promise.all([
    prisma.loginAttempt.groupBy({
      by: ["identifier", "scope"],
      where: { success: false, createdAt: { gte: since } },
      _count: { _all: true },
      _max: { createdAt: true },
      orderBy: { _count: { identifier: "desc" } },
      take: opts.limit ?? 100,
    }),
    prisma.loginAttempt.groupBy({ by: ["scope"], where: { success: false, createdAt: { gte: since } }, _count: { _all: true } }),
    prisma.loginAttempt.groupBy({
      by: ["ip"],
      where: { success: false, createdAt: { gte: since }, ip: { not: null } },
      _count: { _all: true },
      orderBy: { _count: { ip: "desc" } },
      take: 10,
    }),
  ]);
  return {
    hours,
    since: since.toISOString(),
    totals: Object.fromEntries(byScope.map((g) => [g.scope, g._count._all])) as Record<string, number>,
    accounts: groups.map((g) => ({
      scope: g.scope,
      scopeLabel: SCOPE_LABEL[g.scope] ?? g.scope,
      ...describeIdentifier(g.identifier, g.scope),
      failures: g._count._all,
      lastAt: g._max.createdAt?.toISOString() ?? null,
    })),
    topIps: ips.map((g) => ({ ip: g.ip, failures: g._count._all })),
  };
}

/** Accounts whose lockout has not run out yet (console staff, workspace staff, customers). */
export async function lockedAccounts(now = new Date()) {
  const where = { lockedUntil: { gt: now } };
  const [staff, users, clients] = await Promise.all([
    prisma.platformUser.findMany({ where, select: { id: true, email: true, lockedUntil: true, failedLoginAttempts: true }, orderBy: { lockedUntil: "desc" }, take: 100 }),
    prisma.tenantUser.findMany({ where, select: { id: true, email: true, tenantId: true, lockedUntil: true, failedLoginAttempts: true }, orderBy: { lockedUntil: "desc" }, take: 100 }),
    prisma.client.findMany({ where, select: { id: true, email: true, tenantId: true, lockedUntil: true, failedLoginAttempts: true }, orderBy: { lockedUntil: "desc" }, take: 100 }),
  ]);
  const tenantIds = [...new Set([...users, ...clients].map((u) => u.tenantId))];
  const tenants = new Map((await prisma.tenant.findMany({ where: { id: { in: tenantIds } }, select: { id: true, name: true } })).map((t) => [t.id, t.name]));
  const row = (kind: "PLATFORM" | "TENANT" | "CLIENT", u: { id: string; email: string; lockedUntil: Date | null; failedLoginAttempts: number; tenantId?: string }) => ({
    kind,
    id: u.id,
    who: kind === "PLATFORM" ? u.email : maskEmail(u.email),
    tenantId: u.tenantId ?? null,
    tenantName: u.tenantId ? (tenants.get(u.tenantId) ?? null) : null,
    lockedUntil: u.lockedUntil?.toISOString() ?? null,
    failedAttempts: u.failedLoginAttempts,
  });
  return [...staff.map((u) => row("PLATFORM", u)), ...users.map((u) => row("TENANT", u)), ...clients.map((u) => row("CLIENT", u))];
}

/**
 * A stable handle for a session that is not its id: session ids are token
 * hashes, and rows from before hashing still hold the raw token, so the id
 * itself never leaves the server.
 */
const sessionRef = (id: string) => crypto.createHash("sha256").update(`session-ref:${id}`).digest("hex").slice(0, 24);

async function liveStaffSessions(now: Date) {
  return prisma.session.findMany({
    where: { userType: "PLATFORM", revokedAt: null, expiresAt: { gt: now } },
    orderBy: [{ lastSeenAt: { sort: "desc", nulls: "last" } }, { issuedAt: "desc" }],
    take: 500,
    select: { id: true, userId: true, scope: true, issuedAt: true, expiresAt: true, lastSeenAt: true, mfaAt: true, ip: true, userAgent: true },
  });
}

/** Live console staff sessions (`current` marks the caller's own). */
export async function staffSessions(currentSessionId: string | null, now = new Date()) {
  const rows = await liveStaffSessions(now);
  const staff = new Map(
    (await prisma.platformUser.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.userId))] } }, select: { id: true, email: true } })).map((u) => [u.id, u.email]),
  );
  return rows.map((r) => ({
    ref: sessionRef(r.id),
    userId: r.userId,
    staff: staff.get(r.userId) ?? r.userId,
    scope: r.scope,
    issuedAt: r.issuedAt.toISOString(),
    expiresAt: r.expiresAt.toISOString(),
    lastSeenAt: r.lastSeenAt?.toISOString() ?? null,
    mfaAt: r.mfaAt?.toISOString() ?? null,
    ip: r.ip,
    userAgent: r.userAgent,
    current: currentSessionId !== null && r.id === currentSessionId,
  }));
}

/** Sign a staff session out now. Your own current session cannot be revoked here (use Sign out). */
export async function revokeStaffSession(ref: string, currentSessionId: string | null, now = new Date()) {
  const row = (await liveStaffSessions(now)).find((r) => sessionRef(r.id) === ref);
  if (!row) throw new DomainError(404, "not_found", "That session has already ended.");
  if (currentSessionId && row.id === currentSessionId) throw new DomainError(409, "session_is_current", "This is your own session. Use Sign out instead.");
  const r = await prisma.session.updateMany({ where: { id: row.id, revokedAt: null }, data: { revokedAt: now } });
  if (!r.count) throw new DomainError(404, "not_found", "That session has already ended.");
  return { ref, userId: row.userId, ip: row.ip, issuedAt: row.issuedAt.toISOString() };
}
