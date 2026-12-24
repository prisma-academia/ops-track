import { readSessionToken, getSession } from "@/lib/auth/session";
import { mfaStatus, requireStepUp } from "@/lib/auth/mfa";
import { DomainError } from "@/lib/api/domain-error";

/** ID-005: call after requirePlatformActor() on sensitive console actions. */
export async function requirePlatformStepUp(userId: string) {
  const session = await getSession(await readSessionToken("PLATFORM"));
  await requireStepUp(userId, session);
}

/**
 * Q32: the strict form for support edit sessions. A fresh code is always
 * needed, so staff without two-step sign-in can't pass (requireStepUp lets
 * them through).
 */
export async function requirePlatformFreshCode(userId: string) {
  if (!(await mfaStatus(userId)).enabledAt) {
    throw new DomainError(409, "enrol_mfa_first", "Turn on two-step sign-in for your own account (My security) first: this needs a fresh code.");
  }
  await requirePlatformStepUp(userId);
}

/**
 * ID-005: the same for workspace staff with two-step sign-in on (a code on this session in the last 10 minutes).
 * Q31: used on owner resets of an authenticator, permission and role changes,
 * password resets and approval limits.
 */
export async function requireTenantStepUp(userId: string) {
  const session = await getSession(await readSessionToken("TENANT"));
  // Q32: a support session carries no code of its own, so these actions stay with the workspace's own people.
  if (session?.impersonationId) throw new DomainError(403, "support_action_forbidden", "OpsTrack support can't do this in a support session. Ask the workspace owner.");
  await requireStepUp({ type: "TENANT", id: userId }, session);
}

/**
 * Q31 follow-up: the strict form for handing over workspace ownership. A fresh
 * code is always needed, so an owner without two-step sign-in sets it up first
 * (requireStepUp alone lets them through).
 */
export async function requireTenantFreshCode(userId: string) {
  const session = await getSession(await readSessionToken("TENANT"));
  if (session?.impersonationId) throw new DomainError(403, "support_action_forbidden", "OpsTrack support can't do this in a support session. Ask the workspace owner.");
  if (!(await mfaStatus({ type: "TENANT", id: userId })).enabledAt) {
    throw new DomainError(409, "enrol_mfa_first", "Turn on two-step sign-in for your own account (My profile) first: this needs a fresh code.");
  }
  await requireStepUp({ type: "TENANT", id: userId }, session);
}
