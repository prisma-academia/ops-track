import type { TenantScope } from "./scope";

/**
 * SS-002: phone number checks by one-time code, and the staff member's
 * phone fields they confirm. Every lookup is by id within the scope's tenant
 * and the user it belongs to, so a check from another workspace or another
 * person reads as "not found".
 */
export function phoneVerificationsRepo(scope: TenantScope) {
  const { db, tenantId } = scope;
  return {
    async userPhone(userId: string) {
      return db.tenantUser.findFirst({ where: { id: userId, tenantId }, select: { id: true, phone: true, phoneVerifiedAt: true, status: true } });
    },

    async countSince(userId: string, since: Date) {
      return db.phoneVerification.count({ where: { tenantId, userId, createdAt: { gte: since } } });
    },

    async create(input: { userId: string; phone: string; pinId: string; channel: string; expiresAt: Date }) {
      return db.phoneVerification.create({ data: { tenantId, ...input }, select: { id: true, expiresAt: true } });
    },

    async find(id: string, userId: string) {
      return db.phoneVerification.findFirst({ where: { id, tenantId, userId } });
    },

    async addAttempt(id: string) {
      await db.phoneVerification.updateMany({ where: { id, tenantId, verifiedAt: null }, data: { attempts: { increment: 1 } } });
    },

    /** Marks the check used and the user's number confirmed, only if the number is still the one checked. */
    async markVerified(id: string, userId: string, rawPhone: string, at: Date) {
      const used = await db.phoneVerification.updateMany({ where: { id, tenantId, userId, verifiedAt: null }, data: { verifiedAt: at } });
      if (!used.count) return false;
      const user = await db.tenantUser.updateMany({ where: { id: userId, tenantId, phone: rawPhone }, data: { phoneVerifiedAt: at } });
      return user.count > 0;
    },
  };
}

export type PhoneVerificationsRepo = ReturnType<typeof phoneVerificationsRepo>;
