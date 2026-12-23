import { prisma } from "@/lib/db/client";
import { staffSessionHandle } from "@/lib/platform/staff-sessions";
import { getSession, readSessionToken } from "@/lib/auth/session";
import { maskEmail } from "@/lib/shared/mask";
import { DomainError } from "@/lib/api/domain-error";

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

export const LOCK_KINDS = ["PLATFORM", "TENANT", "CLIENT"] as const;
export type LockKind = (typeof LOCK_KINDS)[number];

/**
 * CON-012: lift a lockout now (the person called support and proved who they
 * are). Clears lockedUntil and the failed-attempt count; nothing else changes
 * (no password reset, sessions untouched). 404 when the account is not locked.
 */
export async function unlockAccount(kind: LockKind, id: string, now = new Date()) {
  const where = { id, lockedUntil: { gt: now } };
  const data = { lockedUntil: null, failedLoginAttempts: 0 };
  let found: { email: string; tenantId: string | null; lockedUntil: Date | null } | null = null;
  if (kind === "PLATFORM") {
    const u = await prisma.platformUser.findFirst({ where, select: { email: true, lockedUntil: true } });
    if (u) {
      found = { ...u, tenantId: null };
      await prisma.platformUser.updateMany({ where, data });
    }
  } else if (kind === "TENANT") {
    const u = await prisma.tenantUser.findFirst({ where, select: { email: true, tenantId: true, lockedUntil: true } });
    if (u) {
      found = u;
      await prisma.tenantUser.updateMany({ where: { ...where, tenantId: u.tenantId }, data });
    }
  } else {
    const u = await prisma.client.findFirst({ where, select: { email: true, tenantId: true, lockedUntil: true } });
    if (u) {
      found = u;
      await prisma.client.updateMany({ where: { ...where, tenantId: u.tenantId }, data });
    }
  }
  if (!found) throw new DomainError(404, "not_found", "That account is not locked out (any more).");
  return { kind, id, tenantId: found.tenantId, who: kind === "PLATFORM" ? found.email : maskEmail(found.email), wasLockedUntil: found.lockedUntil?.toISOString() ?? null };
}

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
    ref: staffSessionHandle(r.id), // revoke: POST /api/platform/sessions/revoke { handle: ref }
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
