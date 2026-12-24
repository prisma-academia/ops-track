import type { Prisma } from "@/lib/generated/prisma/client";
import { DomainError } from "@/lib/api/domain-error";
import type { TenantScope } from "./scope";

/**
 * ARCH-003: the tenant user aggregate (a staff member of this workspace).
 * Lookups are by id within the scope's tenant, so a user id from another
 * workspace reads as "not found".
 */
export function tenantUsersRepo(scope: TenantScope) {
  const { db, tenantId } = scope;
  return {
    async exists(id: string) {
      return !!(await db.tenantUser.findFirst({ where: { id, tenantId }, select: { id: true } }));
    },

    async requireForApproval(id: string) {
      const user = await db.tenantUser.findFirst({ where: { id, tenantId }, select: { id: true, isOwner: true, approvalLimit: true } });
      if (!user) throw new DomainError(404, "not_found", "User not found.");
      return user;
    },

    async setApprovalLimit(id: string, approvalLimit: number | null) {
      const updated = await db.tenantUser.update({ where: { id, tenantId }, data: { approvalLimit }, select: { approvalLimit: true } });
      return updated.approvalLimit;
    },

    async notificationPrefs(id: string) {
      const user = await db.tenantUser.findFirst({ where: { id, tenantId }, select: { notificationPrefs: true } });
      if (!user) throw new DomainError(404, "not_found", "User not found.");
      return user.notificationPrefs;
    },

    /** "First Last", else the email, else "User" (dashboard greetings). */
    async displayName(id: string) {
      const user = await db.tenantUser.findFirst({ where: { id, tenantId }, select: { firstName: true, lastName: true, email: true } });
      return [user?.firstName, user?.lastName].filter(Boolean).join(" ") || user?.email || "User";
    },

    async setNotificationPrefs(id: string, prefs: Prisma.InputJsonValue) {
      await db.tenantUser.update({ where: { id, tenantId }, data: { notificationPrefs: prefs }, select: { id: true } });
    },
  };
}

export type TenantUsersRepo = ReturnType<typeof tenantUsersRepo>;
