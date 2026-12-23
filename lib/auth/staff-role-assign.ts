import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { assertCanChangeGrants } from "@/lib/auth/grant-policy";
import type { PlatformActor } from "@/lib/auth/permissions";
import { STAFF_ROLE_INFO, type StaffRole } from "@/lib/auth/staff-roles";

/**
 * CON-001: give a staff member a named console role. Copies the role's
 * permissions (non-propagating, like role templates). OWNER is the super
 * admin: only an owner can make or unmake one, and the last active owner
 * can't be demoted. Platform context; the route adds CSRF and step-up.
 */
export async function assignStaffRole(actor: PlatformActor, targetId: string, role: Exclude<StaffRole, "CUSTOM">) {
  const target = await prisma.platformUser.findUnique({ where: { id: targetId } });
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
    const others = await prisma.platformUser.count({ where: { isSuperAdmin: true, status: "ACTIVE", id: { not: target.id } } });
    if (others === 0) throw new DomainError(409, "last_super_admin", "Make someone else an owner first.");
  }
  const before = { staffRole: target.staffRole, isSuperAdmin: target.isSuperAdmin, permissions: target.permissions };
  const updated = await prisma.platformUser.update({
    where: { id: target.id },
    data: { staffRole: role, isSuperAdmin: toOwner, permissions: after },
    select: { id: true, staffRole: true, isSuperAdmin: true, permissions: true },
  });
  return { before, after: updated };
}
