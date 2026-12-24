import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { ALL_TENANT_PERMISSION_KEYS, type TenantActor } from "@/lib/auth/permissions";
import { audit } from "@/lib/auth/audit";
import type { AppModule } from "@/lib/generated/prisma/client";
import {
  assertRoleUsable,
  canWriteFleetUsers,
  canWriteStationUsers,
  filterPermissionsForModule,
  requireAnyPermission,
  type MembershipMode,
} from "@/lib/auth/membership";
import { assertCanChangeGrants } from "@/lib/auth/grant-policy";

/**
 * Apply a tenant role template to a user: copy its filtered permissions into
 * the user's module permissions (copy-at-assignment, AGENTS.md: later template
 * edits never propagate). ID-007: the template id is remembered per module so
 * the role drift report can show where the user's permissions now differ.
 */
export async function applyTenantRole(input: {
  actor: TenantActor;
  targetId: string;
  roleTemplateId: string;
  meta: { ip: string | null; userAgent: string | null };
  /** Audit action; `tenant_user.reapply_role` when coming from the drift report. */
  action?: string;
}) {
  const { actor, targetId, roleTemplateId, meta } = input;
  const target = await prisma.tenantUser.findUnique({ where: { id: targetId } });
  if (!target || target.tenantId !== actor.tenantId) {
    throw new DomainError(404, "not_found", "User not found.");
  }
  if (target.isOwner) {
    throw new DomainError(409, "owner_protected", "Owner permissions cannot be reduced.");
  }

  const preview = await prisma.roleTemplate.findUnique({ where: { id: roleTemplateId } });
  const mode: MembershipMode = preview?.module === "STATION" ? "STATION" : "FLEET";
  if (mode === "STATION") requireAnyPermission(actor, canWriteStationUsers(actor));
  else requireAnyPermission(actor, canWriteFleetUsers(actor));

  if (mode === "STATION" && actor.organizationId && target.organizationId && actor.organizationId !== target.organizationId) {
    throw new DomainError(403, "forbidden", "You can only manage users in your organization.");
  }

  const role = await assertRoleUsable({ actor, roleId: roleTemplateId, mode });
  const perms = expectedPermissions(role.permissions, mode);

  const tenant = await prisma.tenant.findUnique({ where: { id: actor.tenantId }, select: { activeModules: true } });
  if (!tenant || !tenant.activeModules.includes(role.module)) {
    throw new DomainError(403, "module_disabled", `Tenant does not have access to the ${role.module} module.`);
  }

  const before = mode === "STATION" ? target.stationPermissions : target.fleetPermissions;
  assertCanChangeGrants({
    actor: { userId: actor.userId, privileged: actor.isOwner, held: actor.permissions },
    targetId: target.id,
    targetPrivileged: target.isOwner,
    before,
    after: perms,
  });
  const activeModules = Array.from(new Set<AppModule>([...target.activeModules, mode]));

  await prisma.tenantUser.update({
    where: { id: targetId },
    data: mode === "STATION"
      ? { stationPermissions: perms, activeModules, stationRoleTemplateId: role.id }
      : { fleetPermissions: perms, activeModules, fleetRoleTemplateId: role.id },
  });
  await audit({
    actorType: "TENANT_USER",
    actorId: actor.userId,
    action: input.action ?? "tenant_user.apply_role",
    tenantId: actor.tenantId,
    targetType: "TenantUser",
    targetId,
    module: role.module,
    before: { permissions: before } as object,
    after: { permissions: perms, role: role.name, roleTemplateId: role.id } as object,
    ip: meta.ip,
    userAgent: meta.userAgent,
  });
  return { permissions: perms, module: mode, role: { id: role.id, name: role.name } };
}

/** What applying a template grants in a module: known tenant keys of that module only. */
export function expectedPermissions(templatePermissions: readonly string[], mode: MembershipMode): string[] {
  const allowed = new Set<string>(ALL_TENANT_PERMISSION_KEYS);
  return filterPermissionsForModule(templatePermissions.filter((p) => allowed.has(p)), mode);
}
