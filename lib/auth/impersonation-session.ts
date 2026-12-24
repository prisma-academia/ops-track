import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { mintHandoff } from "@/lib/auth/handoff";
import { clearSessionCookie, getSession, readSessionToken } from "@/lib/auth/session";
import { urls } from "@/lib/hosts";
import { audit } from "@/lib/auth/audit";
import type { ImpersonationContext } from "@/lib/db/tenant-context";

/**
 * ID-008 (US-1.4, `10` §2.5): the "view as" sign-in behind an ImpersonationLog
 * row (CON-012). The console never learns a password:
 *
 *  1. Staff start a support session in the console (reason, ≤ 30 min, view
 *     only by default; owners are told).
 *  2. "Open workspace" mints a 60 s, single-use, same-browser hand-off code
 *     (DOM-005) carrying the log id, for the target user or the first owner.
 *  3. The workspace host redeems it into a tenant session that expires with
 *     the log, is marked with its id, and carries no password or MFA state.
 *  4. Every request in it is checked against the log (stopped or past its
 *     time → the session is revoked), view-only sessions write nothing but
 *     the audit log, and audit rows are written as the staff member
 *     (actorType PLATFORM_USER) with the log id.
 */

/** Same rule as lib/platform/impersonation.ts stateOf (kept local: this sits on every request path). */
function stateOf(row: { endedAt: Date | null; expiresAt: Date }, now: Date): "active" | "ended" | "expired" {
  if (row.endedAt) return "ended";
  return row.expiresAt.getTime() <= now.getTime() ? "expired" : "active";
}

export type SupportSessionState = { log: { id: string; platformUserId: string; readOnly: boolean; expiresAt: Date; reason: string; targetUserId: string | null } } | { ended: true };

/** Check a tenant session's support log. Ends (revokes) the session when the log is over. */
export async function checkImpersonation(session: { id: string; tenantId: string | null; impersonationId: string | null }, now = new Date()): Promise<SupportSessionState | null> {
  if (!session.impersonationId) return null;
  const log = await prisma.impersonationLog.findUnique({
    where: { id: session.impersonationId },
    select: { id: true, platformUserId: true, tenantId: true, readOnly: true, expiresAt: true, endedAt: true, reason: true, targetUserId: true },
  });
  if (!log || log.tenantId !== session.tenantId || stateOf(log, now) !== "active") {
    await prisma.session.updateMany({ where: { id: session.id, revokedAt: null }, data: { revokedAt: now } });
    return { ended: true };
  }
  return { log };
}

export function impersonationContext(state: SupportSessionState | null): ImpersonationContext | undefined {
  if (!state || "ended" in state) return undefined;
  return { id: state.log.id, platformUserId: state.log.platformUserId, readOnly: state.log.readOnly };
}

/**
 * Q32: a support edit session logs every change request before it runs, under
 * the staff member (PLATFORM_USER) with the support session id and the user
 * acted as, so the owner sees each one even when the action itself writes no
 * audit row. The action's own rows carry the same id (lib/auth/audit.ts).
 */
export async function recordSupportWrite(input: {
  impersonation: ImpersonationContext;
  tenantId: string;
  viewAsUserId: string;
  method: string;
  path: string | null;
  requestId: string | null;
  ip: string | null;
  userAgent: string | null;
}) {
  await audit({
    actorType: "PLATFORM_USER",
    actorId: input.impersonation.platformUserId,
    action: "support.write",
    tenantId: input.tenantId,
    targetType: "ImpersonationLog",
    targetId: input.impersonation.id,
    after: { method: input.method, path: input.path, requestId: input.requestId, actingAs: input.viewAsUserId },
    impersonationId: input.impersonation.id,
    ip: input.ip,
    userAgent: input.userAgent,
  });
}

/**
 * Console: open the workspace for an active support session of your own.
 * Returns the hand-off URL (code in the fragment, never logged).
 */
export async function openSupportSession(
  id: string,
  actor: { userId: string; isSuperAdmin?: boolean },
  userAgent: string | null,
  now = new Date(),
  /** Q32: the fresh-code check, run only for a session that can make changes. */
  opts: { beforeEdit?: () => Promise<void> } = {},
) {
  const row = await prisma.impersonationLog.findUnique({ where: { id } });
  // Only the staff member who started it opens it: every action maps to their reason.
  if (!row || row.platformUserId !== actor.userId) throw new DomainError(404, "not_found", "Support session not found.");
  if (stateOf(row, now) !== "active") throw new DomainError(409, "impersonation_not_active", "This support session has ended. Start a new one to open the workspace.");
  if (!row.readOnly) {
    // Q32: still a super admin, a named user, and a fresh code.
    if (!actor.isSuperAdmin) throw new DomainError(403, "support_edit_owner_only", "Only a console owner (super admin) can open a support session that can make changes.");
    if (!row.targetUserId) throw new DomainError(400, "support_edit_needs_user", "This support session names no user to act as. Stop it and start a new one.");
    await opts.beforeEdit?.();
  }
  const tenant = await prisma.tenant.findUnique({ where: { id: row.tenantId }, select: { id: true, slug: true } });
  if (!tenant) throw new DomainError(404, "tenant_not_found", "Workspace not found.");
  const user = row.targetUserId
    ? await prisma.tenantUser.findFirst({ where: { id: row.targetUserId, tenantId: tenant.id, status: "ACTIVE" }, select: { id: true } })
    : await prisma.tenantUser.findFirst({ where: { tenantId: tenant.id, isOwner: true, status: "ACTIVE" }, orderBy: { createdAt: "asc" }, select: { id: true } });
  if (!user) throw new DomainError(409, "impersonation_no_user", row.targetUserId ? "That user is no longer active in this workspace." : "This workspace has no active owner to view as.");
  const code = await mintHandoff(prisma, { tenantId: tenant.id, userId: user.id, userType: "TENANT", userAgent, impersonationId: row.id }, now);
  return { url: `${urls.tenant(tenant.slug, "/admin/auth/handoff")}#code=${code}`, viewAsUserId: user.id, expiresAt: row.expiresAt, readOnly: row.readOnly };
}

/** Workspace host: may this hand-off open a support session now? Returns the session settings. */
export async function supportSessionForHandoff(impersonationId: string, tenantId: string, userId: string, now = new Date()) {
  const row = await prisma.impersonationLog.findUnique({ where: { id: impersonationId } });
  if (!row || row.tenantId !== tenantId || stateOf(row, now) !== "active") return null;
  if (row.targetUserId && row.targetUserId !== userId) return null;
  return { id: row.id, platformUserId: row.platformUserId, readOnly: row.readOnly, ttlMs: row.expiresAt.getTime() - now.getTime() };
}

/** Sign out every workspace session opened from a support log (it was stopped or ran out). */
export async function revokeSupportSessions(impersonationId: string, now = new Date()) {
  const r = await prisma.session.updateMany({ where: { impersonationId, revokedAt: null }, data: { revokedAt: now } });
  return r.count;
}

/**
 * Workspace side: stop the support session this browser is in (the banner's
 * "End" button). Ends the log once and signs this session out.
 */
export async function endSupportSessionFromWorkspace(session: { id: string; impersonationId: string | null }, now = new Date()) {
  if (!session.impersonationId) throw new DomainError(409, "impersonation_not_active", "This is not a support session.");
  const row = await prisma.impersonationLog.findUnique({ where: { id: session.impersonationId } });
  if (row && !row.endedAt) {
    const expired = stateOf(row, now) === "expired";
    await prisma.impersonationLog.updateMany({ where: { id: row.id, endedAt: null }, data: { endedAt: expired ? row.expiresAt : now, endReason: expired ? "expired" : "ended" } });
  }
  await revokeSupportSessions(session.impersonationId, now);
  return { id: session.impersonationId, tenantId: row?.tenantId ?? null, platformUserId: row?.platformUserId ?? null };
}

/** For the workspace banner: who is viewing, as whom, view only or not, until when. */
export async function supportBanner(impersonationId: string) {
  const row = await prisma.impersonationLog.findUnique({ where: { id: impersonationId }, select: { id: true, platformUserId: true, tenantId: true, targetUserId: true, readOnly: true, expiresAt: true, endedAt: true, reason: true } });
  if (!row || row.endedAt) return null;
  const [staff, target] = await Promise.all([
    prisma.platformUser.findUnique({ where: { id: row.platformUserId }, select: { firstName: true, email: true } }),
    // Q32: an edit session always names the user acted as; the banner says who.
    row.targetUserId ? prisma.tenantUser.findFirst({ where: { id: row.targetUserId, tenantId: row.tenantId }, select: { firstName: true, lastName: true, email: true } }) : Promise.resolve(null),
  ]);
  const actingAs = target ? [target.firstName, target.lastName].filter(Boolean).join(" ") || target.email : null;
  return { id: row.id, staff: staff?.firstName || staff?.email || "OpsTrack support", readOnly: row.readOnly, expiresAt: row.expiresAt, reason: row.reason, actingAs };
}

/** The banner's "End": stop the support session behind this browser's tenant session and clear its cookie. */
export async function endCurrentSupportSession() {
  const session = await getSession(await readSessionToken("TENANT"));
  if (!session) throw new DomainError(409, "impersonation_not_active", "This is not a support session.");
  const r = await endSupportSessionFromWorkspace(session);
  await clearSessionCookie("TENANT");
  return r;
}

/** For app/admin/layout.tsx: the banner data when this browser is in a support session. */
export async function currentSupportBanner() {
  const session = await getSession(await readSessionToken("TENANT"));
  if (!session?.impersonationId) return null;
  return supportBanner(session.impersonationId);
}
