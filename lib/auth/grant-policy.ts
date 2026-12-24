import { DomainError } from "@/lib/api/domain-error";

/**
 * SEC-006: rules for any change to another user's permissions.
 *
 * 1. No self-grant: an actor can never change their own permissions.
 * 2. Protected targets: only a privileged actor (platform super admin / tenant
 *    owner) may change a privileged target.
 * 3. Grant only what you hold: a non-privileged actor may only add or remove
 *    permissions that they hold themselves.
 */
export type GrantActor = {
  userId: string;
  /** Platform super admin or tenant owner. */
  privileged: boolean;
  held: ReadonlySet<string>;
};

export function permissionDelta(before: readonly string[], after: readonly string[]): string[] {
  const b = new Set(before);
  const a = new Set(after);
  const changed = new Set<string>();
  for (const p of a) if (!b.has(p)) changed.add(p);
  for (const p of b) if (!a.has(p)) changed.add(p);
  return [...changed].sort();
}

export function assertCanChangeGrants(input: {
  actor: GrantActor;
  targetId: string | null;
  targetPrivileged: boolean;
  before: readonly string[];
  after: readonly string[];
}): void {
  const { actor, targetId, targetPrivileged, before, after } = input;
  if (targetId && targetId === actor.userId) {
    throw new DomainError(403, "self_grant", "You cannot change your own permissions.");
  }
  if (targetPrivileged && !actor.privileged) {
    throw new DomainError(403, "target_protected", "This user's permissions can only be changed by an owner.");
  }
  if (actor.privileged) return;
  const notHeld = permissionDelta(before, after).filter((p) => !actor.held.has(p));
  if (notHeld.length > 0) {
    throw new DomainError(
      403,
      "grant_exceeds_own",
      `You can only grant or remove permissions you hold yourself (${notHeld.length} not held).`,
    );
  }
}

/**
 * SEC-006: rules for credential/account actions on another user (reset
 * password, ban/unban). An actor may only act on users they outrank: never
 * on themselves, never on a privileged user unless privileged, and (when not
 * privileged) only on users whose permissions are a subset of their own —
 * otherwise a reset would hand them a more powerful account.
 */
export function assertCanActOnUser(input: {
  actor: GrantActor;
  target: { id: string; privileged: boolean; permissions: readonly string[] };
  action: string;
}): void {
  const { actor, target, action } = input;
  if (target.id === actor.userId) {
    throw new DomainError(400, "self_action", `Use your own account settings to ${action}.`);
  }
  if (target.privileged && !actor.privileged) {
    throw new DomainError(403, "target_protected", `Only an owner can ${action} for this user.`);
  }
  if (actor.privileged) return;
  const outranks = target.permissions.every((p) => actor.held.has(p));
  if (!outranks) {
    throw new DomainError(403, "target_outranks", `You cannot ${action} for a user with permissions you do not hold.`);
  }
}
