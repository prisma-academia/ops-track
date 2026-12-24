import { z } from "zod";
import { prisma } from "@/lib/db/client";
import { records } from "@/lib/db/repositories/records";
import { DomainError } from "@/lib/api/domain-error";
import { ALL_TENANT_PERMISSION_KEYS, type TenantActor } from "@/lib/auth/permissions";
import { invalidateTenant } from "@/lib/tenant/gate-cache";
import type { AppModule } from "@/lib/generated/prisma/client";

/**
 * Q31 follow-up: the workspace owner hands ownership to a colleague. Behind a
 * strict fresh-code check (requireTenantFreshCode) and a typed e-mail.
 *
 *  - the new owner gets every permission in every module the workspace uses,
 *    no organisation limit (owners see the whole workspace), and a fresh
 *    two-step enrolment grace period (Q5: owners must use it);
 *  - the former owner stays a member: with every permission (`keepAccess`,
 *    the default) or with none (an admin can grant a role later);
 *  - `Tenant.ownerUserId` follows.
 *
 * Exactly one owner before and after. Tenant context.
 */
export const OwnershipTransferBody = z.strictObject({
  /** The new owner's e-mail, typed to confirm. */
  confirmEmail: z.string().trim().min(3).max(320),
  keepAccess: z.boolean().optional().default(true),
});

export async function transferOwnership(actor: TenantActor, targetId: string, input: z.infer<typeof OwnershipTransferBody>, now = new Date()) {
  if (!actor.isOwner) throw new DomainError(403, "forbidden", "Only the workspace owner can hand over ownership.");
  if (targetId === actor.userId) throw new DomainError(409, "self_forbidden", "You already own this workspace.");
  const target = await records.tenantUser(targetId, { id: true, tenantId: true, email: true, status: true, isOwner: true, activeModules: true, organizationId: true });
  if (!target || target.tenantId !== actor.tenantId) throw new DomainError(404, "not_found", "User not found.");
  if (target.status !== "ACTIVE") throw new DomainError(409, "owner_transfer_invalid", "Only an active member can become the owner. Restore their account first.");
  if (target.isOwner) throw new DomainError(409, "owner_transfer_invalid", "This person is already an owner.");
  if (input.confirmEmail.toLowerCase() !== target.email.toLowerCase()) {
    throw new DomainError(400, "confirmation_mismatch", "Type the new owner's e-mail address exactly to confirm.");
  }
  const tenant = await prisma.tenant.findUnique({ where: { id: actor.tenantId }, select: { activeModules: true, ownerUserId: true } });
  if (!tenant) throw new DomainError(404, "not_found", "Workspace not found.");
  const modules = Array.from(new Set<AppModule>([...(tenant.activeModules as AppModule[]), ...(target.activeModules as AppModule[])]));
  const all = [...ALL_TENANT_PERMISSION_KEYS];

  await prisma.$transaction(async (tx) => {
    // Claim: the actor must still be the owner (two hand-overs at once apply once).
    const from = await tx.tenantUser.updateMany({
      where: { id: actor.userId, tenantId: actor.tenantId, isOwner: true, status: "ACTIVE" },
      data: { isOwner: false, stationPermissions: input.keepAccess ? all : [], fleetPermissions: input.keepAccess ? all : [], stationRoleTemplateId: null, fleetRoleTemplateId: null },
    });
    if (from.count !== 1) throw new DomainError(409, "owner_transfer_invalid", "Your ownership changed while this was open. Refresh and try again.");
    const to = await tx.tenantUser.updateMany({
      where: { id: target.id, tenantId: actor.tenantId, status: "ACTIVE", isOwner: false },
      data: { isOwner: true, organizationId: null, activeModules: modules, stationPermissions: all, fleetPermissions: all, stationRoleTemplateId: null, fleetRoleTemplateId: null, approvalLimit: null, mfaGraceStartedAt: null },
    });
    if (to.count !== 1) throw new DomainError(409, "owner_transfer_invalid", "This person's account changed while this was open. Refresh and try again.");
    await tx.tenant.update({ where: { id: actor.tenantId }, data: { ownerUserId: target.id }, select: { id: true } });
  });
  await invalidateTenant(actor.tenantId);
  return { fromUserId: actor.userId, toUserId: target.id, keepAccess: input.keepAccess, previousOwnerUserId: tenant.ownerUserId, at: now.toISOString() };
}
