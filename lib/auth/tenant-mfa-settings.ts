import { prisma } from "@/lib/db/client";
import { invalidateTenant, loadTenantGate } from "@/lib/tenant/gate-cache";
import { records } from "@/lib/db/repositories/records";
import { runWithContext } from "@/lib/db/tenant-context";
import { getSession, readSessionToken } from "@/lib/auth/session";
import { mfaGateExempt, parseTenantMfaPolicy, tenantMfaEnrolmentPending, tenantMfaRequiredFor, type TenantMfaPolicy } from "@/lib/auth/tenant-mfa-policy";

/** Q5: the workspace two-step sign-in policy (cached with the tenant gate, 15 s). */
export async function getTenantMfaPolicy(tenantId: string): Promise<TenantMfaPolicy> {
  return parseTenantMfaPolicy((await loadTenantGate(tenantId))?.staffMfaPolicy);
}

/** Is two-step sign-in required for this person by the workspace policy? */
export async function tenantMfaRequired(actor: { tenantId: string; isOwner: boolean }): Promise<boolean> {
  return tenantMfaRequiredFor(await getTenantMfaPolicy(actor.tenantId), actor);
}

/** Owner changes the policy. Returns before/after for the audit row; the caller checks owner and step-up. */
export async function setTenantMfaPolicy(tenantId: string, policy: TenantMfaPolicy) {
  const before = await getTenantMfaPolicy(tenantId);
  await prisma.tenant.update({ where: { id: tenantId }, data: { staffMfaPolicy: policy }, select: { id: true } });
  await invalidateTenant(tenantId);
  // Who the new policy leaves without two-step sign-in (they get the enrolment prompt on their next page).
  const staff = await prisma.tenantUser.findMany({ where: { tenantId, status: "ACTIVE", mfaEnabledAt: null }, select: { isOwner: true } });
  const mustEnrol = staff.filter((u) => tenantMfaRequiredFor(policy, u)).length;
  return { before, after: policy, mustEnrol };
}

/**
 * For app/admin/layout.tsx: should this browser show the enrolment prompt?
 * Signed-in (FULL scope) workspace staff the policy applies to, without
 * two-step sign-in; never in support, app or kiosk sessions.
 */
export async function currentMfaEnrolmentPrompt(): Promise<{ policy: TenantMfaPolicy; isOwner: boolean } | null> {
  const session = await getSession(await readSessionToken("TENANT"));
  if (!session || session.userType !== "TENANT" || !session.tenantId || session.scope !== "FULL") return null;
  if (mfaGateExempt(session, null)) return null;
  const tenantId = session.tenantId;
  const user = await runWithContext({ mode: "tenant-admin", tenantId }, () => records.tenantUser(session.userId, { tenantId: true, isOwner: true, mfaEnabledAt: true, status: true }));
  if (!user || user.tenantId !== tenantId || user.status !== "ACTIVE") return null;
  const policy = await getTenantMfaPolicy(tenantId);
  return tenantMfaEnrolmentPending(policy, user) ? { policy, isOwner: user.isOwner } : null;
}

/** Owner view: how many active staff have two-step sign-in on, and how many still have to set it up. */
export async function tenantMfaCoverage(tenantId: string) {
  const policy = await getTenantMfaPolicy(tenantId);
  const staff = await prisma.tenantUser.findMany({ where: { tenantId, status: "ACTIVE" }, select: { isOwner: true, mfaEnabledAt: true } });
  return {
    policy,
    staff: staff.length,
    enrolled: staff.filter((u) => u.mfaEnabledAt).length,
    mustEnrol: staff.filter((u) => !u.mfaEnabledAt && tenantMfaRequiredFor(policy, u)).length,
  };
}
