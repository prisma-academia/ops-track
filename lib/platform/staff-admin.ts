import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { roleForPermissions } from "@/lib/auth/staff-roles";

/**
 * Console data the staff, role-template and manual-subscription routes read
 * and write (moved out of the route files unchanged, ARCH-003). Platform
 * records, not tenant-scoped.
 */

// ---------------------------------------------------------------- role templates

export async function listPlatformRoleTemplates() {
  return prisma.roleTemplate.findMany({
    where: { scope: "PLATFORM" },
    orderBy: [{ isSystem: "desc" }, { name: "asc" }],
  });
}

export async function createPlatformRoleTemplate(name: string, permissions: string[]) {
  const existing = await prisma.roleTemplate.findFirst({ where: { scope: "PLATFORM", tenantId: null, name } });
  if (existing) throw new DomainError(409, "name_taken", "Role name already exists.");
  return prisma.roleTemplate.create({ data: { scope: "PLATFORM", name, permissions, isSystem: false } });
}

/** A custom platform role template (system roles cannot be modified). */
export async function requireEditablePlatformRoleTemplate(id: string) {
  const existing = await prisma.roleTemplate.findUnique({ where: { id } });
  if (!existing || existing.scope !== "PLATFORM") throw new DomainError(404, "not_found", "Role template not found.");
  if (existing.isSystem) throw new DomainError(409, "system_role", "System roles cannot be modified.");
  return existing;
}

export async function updatePlatformRoleTemplate(id: string, data: { name?: string; permissions?: string[] }) {
  return prisma.roleTemplate.update({
    where: { id },
    data: {
      ...(data.name ? { name: data.name } : {}),
      ...(data.permissions ? { permissions: data.permissions } : {}),
    },
  });
}

/** Any platform role template, for applying to a staff member. */
export async function requirePlatformRoleTemplate(id: string) {
  const role = await prisma.roleTemplate.findUnique({ where: { id } });
  if (!role || role.scope !== "PLATFORM") throw new DomainError(400, "invalid_role", "Role template is not a platform role.");
  return role;
}

// ---------------------------------------------------------------- staff members

export async function requirePlatformUser(id: string) {
  const user = await prisma.platformUser.findUnique({ where: { id } });
  if (!user) throw new DomainError(404, "not_found", "User not found.");
  return user;
}

/**
 * CON-001: the role label follows the permissions (a hand-edited set is CUSTOM).
 * ID-007: `roleTemplateId` records the template applied (role drift); omitted = unchanged.
 */
export async function setPlatformUserPermissions(id: string, permissions: string[], isSuperAdmin: boolean, roleTemplateId?: string) {
  await prisma.platformUser.update({
    where: { id },
    data: { permissions, staffRole: roleForPermissions(permissions, isSuperAdmin), ...(roleTemplateId ? { roleTemplateId } : {}) },
  });
}

// ---------------------------------------------------------------- manual subscriptions

export async function listManualSubscriptions(opts: { tenantId: string | null; cursor: string | null; take: number }) {
  return prisma.tenantSubscription.findMany({
    where: opts.tenantId ? { tenantId: opts.tenantId } : undefined,
    orderBy: { recordedAt: "desc" },
    take: opts.take,
    ...(opts.cursor ? { skip: 1, cursor: { id: opts.cursor } } : {}),
    include: { tenant: { select: { id: true, name: true, slug: true } } },
  });
}

export async function recordManualSubscription(input: {
  tenantId: string;
  amount: number;
  currency: string;
  description?: string;
  receiptRef?: string;
  startDate: Date;
  endDate: Date;
  recordedById: string;
}) {
  if (input.endDate <= input.startDate) throw new DomainError(400, "invalid_dates", "End date must be after start date.");
  const tenant = await prisma.tenant.findUnique({ where: { id: input.tenantId } });
  if (!tenant) throw new DomainError(404, "tenant_not_found", "Tenant not found.");
  return prisma.tenantSubscription.create({
    data: {
      tenantId: input.tenantId,
      amount: input.amount,
      currency: input.currency,
      description: input.description ?? null,
      receiptRef: input.receiptRef ?? null,
      startDate: input.startDate,
      endDate: input.endDate,
      status: "ACTIVE",
      recordedById: input.recordedById,
    },
  });
}

export async function revokeManualSubscription(id: string, revokedById: string, revokedReason: string | undefined) {
  const sub = await prisma.tenantSubscription.findUnique({ where: { id } });
  if (!sub) throw new DomainError(404, "not_found", "Subscription not found.");
  if (sub.status !== "ACTIVE") throw new DomainError(400, "not_active", "Subscription is not active.");
  const updated = await prisma.tenantSubscription.update({
    where: { id },
    data: { status: "REVOKED", revokedById, revokedAt: new Date(), revokedReason: revokedReason ?? null },
  });
  return { sub, updated };
}
