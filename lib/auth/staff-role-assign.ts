import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { assertCanChangeGrants } from "@/lib/auth/grant-policy";
import { PERMISSIONS, type PlatformActor } from "@/lib/auth/permissions";
import { STAFF_ROLE_INFO, type StaffRole } from "@/lib/auth/staff-roles";

/**
 * CON-001: give a staff member a named console role. Copies the role's
 * permissions (non-propagating, like role templates). OWNER is the super
 * admin: only an owner can make or unmake one, and the last active owner
 * can't be demoted. Platform context; the route adds CSRF and step-up.
 *
 * todov1/22 §2.1 four-eyes: a role change needs a second approver
 * (PlatformApproval kind `staff.set_role`) whenever another staff member could
 * approve it. The checks run when it is asked for and again, as the approver,
 * when it is approved.
 */
type Db = Pick<typeof prisma, "platformUser">;
export type AssignableStaffRole = Exclude<StaffRole, "CUSTOM">;

async function checkChange(actor: PlatformActor, targetId: string, role: AssignableStaffRole, db: Db) {
  const target = await db.platformUser.findUnique({ where: { id: targetId } });
  if (!target) throw new DomainError(404, "not_found", "User not found.");
  const toOwner = role === "OWNER";
  if ((toOwner || target.isSuperAdmin) && !actor.isSuperAdmin) {
    throw new DomainError(403, "target_protected", "Only an owner can make or change an owner.");
  }
  const after = [...STAFF_ROLE_INFO[role].permissions!];
  assertCanChangeGrants({
    actor: { userId: actor.userId, privileged: actor.isSuperAdmin, held: actor.permissions },
    targetId: target.id,
    targetPrivileged: target.isSuperAdmin,
    before: target.permissions,
    after,
  });
  if (target.isSuperAdmin && !toOwner && target.status === "ACTIVE") {
    const others = await db.platformUser.count({ where: { isSuperAdmin: true, status: "ACTIVE", id: { not: target.id } } });
    if (others === 0) throw new DomainError(409, "last_super_admin", "Make someone else an owner first.");
  }
  return { target, after, toOwner };
}

/** Throws if `actor` may not make this change (used before asking for approval). */
export async function assertStaffRoleChangeAllowed(actor: PlatformActor, targetId: string, role: AssignableStaffRole, db: Db = prisma) {
  const { target } = await checkChange(actor, targetId, role, db);
  if ((target.isSuperAdmin ? "OWNER" : target.staffRole) === role) throw new DomainError(409, "invalid_transition", "They already have this role.");
  return target;
}

export async function assignStaffRole(actor: PlatformActor, targetId: string, role: AssignableStaffRole, db: Db = prisma) {
  const { target, after, toOwner } = await checkChange(actor, targetId, role, db);
  const before = { staffRole: target.staffRole, isSuperAdmin: target.isSuperAdmin, permissions: target.permissions };
  const updated = await db.platformUser.update({
    where: { id: target.id },
    // ID-007: a named role replaces any applied template as what drift compares against.
    data: { staffRole: role, isSuperAdmin: toOwner, permissions: after, roleTemplateId: null },
    select: { id: true, staffRole: true, isSuperAdmin: true, permissions: true },
  });
  return { before, after: updated };
}

/**
 * Another active staff member (not the requester, not the person whose role
 * changes) who could approve: an owner, or someone holding users:write. For a
 * change that makes or unmakes an owner, only another owner counts. With
 * nobody else, the change applies at once (a one-person console can't have a
 * second approver) and the audit row says so.
 */
export async function hasSecondApprover(requesterId: string, targetId: string, ownerChange: boolean, db: Db = prisma): Promise<boolean> {
  const n = await db.platformUser.count({
    where: {
      status: "ACTIVE",
      id: { notIn: [requesterId, targetId] },
      ...(ownerChange ? { isSuperAdmin: true } : { OR: [{ isSuperAdmin: true }, { permissions: { has: PERMISSIONS.PLATFORM_USERS_WRITE.key } }] }),
    },
  });
  return n > 0;
}

/** Load a staff member as an actor inside a transaction (the approver of a role change). */
export async function platformActorFromDb(userId: string, db: Db): Promise<PlatformActor> {
  const u = await db.platformUser.findUnique({ where: { id: userId }, select: { id: true, isSuperAdmin: true, permissions: true, status: true } });
  if (!u || u.status !== "ACTIVE") throw new DomainError(403, "forbidden", "Your account can't approve this.");
  return { kind: "platform", userId: u.id, isSuperAdmin: u.isSuperAdmin, permissions: new Set(u.permissions) };
}
