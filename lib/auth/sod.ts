import { DomainError } from "@/lib/api/domain-error";
import type { PermissionKey } from "@/lib/auth/permissions";

/**
 * SEC-007: segregation of duties for money/stock approvals.
 *
 * - The approver must hold the *web* permission itself. Mobile-app
 *   equivalences (MOBILE_EQUIVALENT_PERMISSIONS) let field staff record
 *   things; they never let them approve.
 * - Maker ≠ checker: the person who recorded an item cannot approve or
 *   reject it. The tenant owner is exempt (single-person businesses);
 *   a tenant policy to remove the exemption is tracked as ID-002.
 */
export type SodActor = {
  userId: string;
  isOwner: boolean;
  permissions: ReadonlySet<string>;
};

export function assertCanApprove(input: {
  actor: SodActor;
  permission: PermissionKey;
  recordedById: string | null | undefined;
  what: string;
}): void {
  const { actor, permission, recordedById, what } = input;
  if (!actor.isOwner && !actor.permissions.has(permission)) {
    throw new DomainError(403, "approval_forbidden", `You do not have permission to review ${what}.`);
  }
  if (!actor.isOwner && recordedById && recordedById === actor.userId) {
    throw new DomainError(403, "sod_self_review", `You cannot review ${what} that you recorded yourself.`);
  }
}
