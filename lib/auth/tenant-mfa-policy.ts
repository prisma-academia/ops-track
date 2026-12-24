import { z } from "zod";

/**
 * Q5 (ID-005, CON-001 for workspaces): who must use two-step sign-in in a
 * workspace. Owner decision 2026-12-24: required for owners by default, other
 * staff optional; the owner can require it for everyone (or, not advised,
 * make it optional for owners too).
 *
 * Enrolment flow: staff the policy applies to who have not set it up can
 * still sign in and read, but every page shows the enrolment prompt and every
 * change is refused (`mfa_enrolment_required`) until they do. Not applied
 * (notYet) to mobile app and kiosk sessions: the app has no code screen yet,
 * so blocking them would lock owners out of the app. Support ("view as")
 * sessions are not gated either: they carry no MFA state of their own.
 */
export const TENANT_MFA_POLICIES = ["owners", "all", "optional"] as const;
export type TenantMfaPolicy = (typeof TENANT_MFA_POLICIES)[number];
export const DEFAULT_TENANT_MFA_POLICY: TenantMfaPolicy = "owners";

export const TENANT_MFA_POLICY_LABELS: Record<TenantMfaPolicy, string> = {
  owners: "Required for owners, optional for other staff (recommended)",
  all: "Required for everyone who signs in to the workspace",
  optional: "Optional for everyone (not recommended)",
};

/** Q5 follow-up: `graceDays` (0–90) is optional; omitted keeps the current value. */
export const TenantMfaPolicyBody = z.strictObject({ policy: z.enum(TENANT_MFA_POLICIES), graceDays: z.number().int().min(0).max(90).optional() });

/** Unknown or missing values (old cached rows) read as the default. */
export function parseTenantMfaPolicy(value: unknown): TenantMfaPolicy {
  return (TENANT_MFA_POLICIES as readonly string[]).includes(value as string) ? (value as TenantMfaPolicy) : DEFAULT_TENANT_MFA_POLICY;
}

export function tenantMfaRequiredFor(policy: TenantMfaPolicy, user: { isOwner: boolean }): boolean {
  return policy === "all" || (policy === "owners" && user.isOwner);
}

/** Sessions the enrolment gate does not apply to yet (see the note above). */
export function mfaGateExempt(session: { deviceId?: string | null; idleLimitSec?: number | null; impersonationId?: string | null }, mobileHeader: string | null): boolean {
  return !!session.impersonationId || !!session.deviceId || session.idleLimitSec != null || mobileHeader === "1";
}

/** True when this person must set up two-step sign-in before changing anything. */
export function tenantMfaEnrolmentPending(policy: unknown, user: { isOwner: boolean; mfaEnabledAt: Date | null }): boolean {
  return !user.mfaEnabledAt && tenantMfaRequiredFor(parseTenantMfaPolicy(policy), user);
}

/**
 * Q5 follow-up: the enrolment grace period. A person the policy newly covers
 * (or every covered person when this shipped) gets `graceDays` days, shown as a
 * banner with the deadline; after that the enrolment gate refuses their
 * changes. The clock starts the first time the gate finds them uncovered
 * (`TenantUser.mfaGraceStartedAt`), and restarts when the owner changes the
 * policy or ownership is handed over. 0 days = blocked at once.
 */
export const DEFAULT_TENANT_MFA_GRACE_DAYS = 14;
export const MAX_TENANT_MFA_GRACE_DAYS = 90;
const DAY_MS = 86_400_000;

export function parseTenantMfaGraceDays(value: unknown): number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= MAX_TENANT_MFA_GRACE_DAYS ? value : DEFAULT_TENANT_MFA_GRACE_DAYS;
}

export type MfaEnrolmentState =
  | { pending: false }
  | { pending: true; deadline: Date; blocking: boolean; /** The grace clock has not started yet: the caller records `now` as its start. */ needsStart: boolean };

/** Pure: where this person stands against the workspace policy and its grace period. */
export function tenantMfaEnrolmentState(
  policy: unknown,
  graceDays: unknown,
  user: { isOwner: boolean; mfaEnabledAt: Date | null; mfaGraceStartedAt?: Date | null },
  now = new Date(),
): MfaEnrolmentState {
  if (!tenantMfaEnrolmentPending(policy, user)) return { pending: false };
  const days = parseTenantMfaGraceDays(graceDays);
  const start = user.mfaGraceStartedAt ?? now;
  const deadline = new Date(start.getTime() + days * DAY_MS);
  return { pending: true, deadline, blocking: days === 0 || deadline.getTime() <= now.getTime(), needsStart: !user.mfaGraceStartedAt };
}
