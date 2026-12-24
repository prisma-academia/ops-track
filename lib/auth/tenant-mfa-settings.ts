import { prisma } from "@/lib/db/client";
import { invalidateTenant, loadTenantGate } from "@/lib/tenant/gate-cache";
import { records } from "@/lib/db/repositories/records";
import { runWithContext } from "@/lib/db/tenant-context";
import { getSession, readSessionToken } from "@/lib/auth/session";
import {
  mfaGateExempt,
  parseTenantMfaGraceDays,
  parseTenantMfaPolicy,
  tenantMfaEnrolmentState,
  tenantMfaRequiredFor,
  type TenantMfaPolicy,
} from "@/lib/auth/tenant-mfa-policy";

/** Q5: the workspace two-step sign-in policy (cached with the tenant gate, 15 s). */
export async function getTenantMfaPolicy(tenantId: string): Promise<TenantMfaPolicy> {
  return parseTenantMfaPolicy((await loadTenantGate(tenantId))?.staffMfaPolicy);
}

/** Q5 follow-up: the enrolment grace period in days (default 14). */
export async function getTenantMfaGraceDays(tenantId: string): Promise<number> {
  return parseTenantMfaGraceDays((await loadTenantGate(tenantId))?.staffMfaGraceDays);
}

/** Is two-step sign-in required for this person by the workspace policy? */
export async function tenantMfaRequired(actor: { tenantId: string; isOwner: boolean }): Promise<boolean> {
  return tenantMfaRequiredFor(await getTenantMfaPolicy(actor.tenantId), actor);
}

/**
 * Q5 follow-up: start the grace clock for a person the policy covers (once:
 * only when it has not started). Tenant context.
 */
export async function startMfaGrace(tenantId: string, userId: string, now = new Date()) {
  await prisma.tenantUser.updateMany({ where: { id: userId, tenantId, mfaGraceStartedAt: null }, data: { mfaGraceStartedAt: now } });
}

/** Restart the grace clock for everyone in the workspace without two-step sign-in (policy change). Tenant context. */
async function restartMfaGrace(tenantId: string) {
  await prisma.tenantUser.updateMany({ where: { tenantId, mfaEnabledAt: null, mfaGraceStartedAt: { not: null } }, data: { mfaGraceStartedAt: null } });
}

/**
 * Owner changes the policy and/or the grace period. Returns before/after for
 * the audit row; the caller checks owner and step-up. A changed policy
 * restarts the grace clock for people without two-step sign-in, so someone it
 * newly covers gets the full grace period.
 */
export async function setTenantMfaPolicy(tenantId: string, policy: TenantMfaPolicy, graceDays?: number) {
  const before = { policy: await getTenantMfaPolicy(tenantId), graceDays: await getTenantMfaGraceDays(tenantId) };
  const nextGrace = graceDays ?? before.graceDays;
  await prisma.tenant.update({ where: { id: tenantId }, data: { staffMfaPolicy: policy, staffMfaGraceDays: nextGrace }, select: { id: true } });
  if (policy !== before.policy) await restartMfaGrace(tenantId);
  await invalidateTenant(tenantId);
  // Who the new policy leaves without two-step sign-in (they get the enrolment banner on their next page).
  const staff = await prisma.tenantUser.findMany({ where: { tenantId, status: "ACTIVE", mfaEnabledAt: null }, select: { isOwner: true } });
  const mustEnrol = staff.filter((u) => tenantMfaRequiredFor(policy, u)).length;
  return { before, after: { policy, graceDays: nextGrace }, mustEnrol };
}

export type MfaEnrolmentPromptState = { policy: TenantMfaPolicy; isOwner: boolean; deadline: string; blocking: boolean; graceDays: number };

/**
 * For app/admin/layout.tsx: should this browser show the enrolment banner
 * (grace period running, with the deadline) or the blocking prompt (grace
 * period over)? Signed-in (FULL scope) workspace staff the policy applies to,
 * without two-step sign-in; never in support, app or kiosk sessions. Starts
 * the grace clock the first time it finds someone.
 */
export async function currentMfaEnrolmentPrompt(now = new Date()): Promise<MfaEnrolmentPromptState | null> {
  const session = await getSession(await readSessionToken("TENANT"));
  if (!session || session.userType !== "TENANT" || !session.tenantId || session.scope !== "FULL") return null;
  if (mfaGateExempt(session, null)) return null;
  const tenantId = session.tenantId;
  return runWithContext({ mode: "tenant-admin", tenantId }, async () => {
    const user = await records.tenantUser(session.userId, { id: true, tenantId: true, isOwner: true, mfaEnabledAt: true, mfaGraceStartedAt: true, status: true });
    if (!user || user.tenantId !== tenantId || user.status !== "ACTIVE") return null;
    const [policy, graceDays] = await Promise.all([getTenantMfaPolicy(tenantId), getTenantMfaGraceDays(tenantId)]);
    const state = tenantMfaEnrolmentState(policy, graceDays, user, now);
    if (!state.pending) return null;
    if (state.needsStart) await startMfaGrace(tenantId, user.id, now);
    return { policy, isOwner: user.isOwner, deadline: state.deadline.toISOString(), blocking: state.blocking, graceDays };
  });
}

/** Owner view: how many active staff have two-step sign-in on, and how many still have to set it up. */
export async function tenantMfaCoverage(tenantId: string, now = new Date()) {
  const [policy, graceDays] = await Promise.all([getTenantMfaPolicy(tenantId), getTenantMfaGraceDays(tenantId)]);
  const staff = await prisma.tenantUser.findMany({ where: { tenantId, status: "ACTIVE" }, select: { isOwner: true, mfaEnabledAt: true, mfaGraceStartedAt: true } });
  const states = staff.map((u) => tenantMfaEnrolmentState(policy, graceDays, u, now));
  return {
    policy,
    graceDays,
    staff: staff.length,
    enrolled: staff.filter((u) => u.mfaEnabledAt).length,
    mustEnrol: states.filter((s) => s.pending).length,
    /** Q5 follow-up: of those, how many are past their deadline (their changes are refused). */
    overdue: states.filter((s) => s.pending && s.blocking).length,
  };
}
