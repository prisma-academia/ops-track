import type { TenantScope } from "./scope";

/**
 * Q20 (FLT-012): disputes on approved transporter settlements. Every query
 * carries the scope's tenantId.
 */
const DISPUTE_SELECT = {
  id: true,
  settlementId: true,
  transporterId: true,
  transportId: true,
  reason: true,
  raisedAt: true,
  raisedByMemberId: true,
  raisedById: true,
  status: true,
  decidedAt: true,
  decidedById: true,
  decisionNote: true,
  adjustmentAmount: true,
} as const;

export function settlementDisputesRepo(scope: TenantScope) {
  const { db, tenantId } = scope;
  return {
    /** One dispute by id, or null. */
    findById(id: string) {
      return db.settlementDispute.findFirst({ where: { id, tenantId }, select: DISPUTE_SELECT });
    },

    /** A settlement by id with what a dispute needs, optionally limited to one transporter. */
    settlement(settlementId: string, transporterId?: string) {
      return db.tripSettlement.findFirst({
        where: { id: settlementId, tenantId, ...(transporterId ? { transporterId } : {}) },
        select: { id: true, status: true, transportId: true, transporterId: true, feeNet: true, approvedById: true },
      });
    },

    /** The open dispute on a settlement, if any (one at a time). */
    openFor(settlementId: string) {
      return db.settlementDispute.findFirst({ where: { tenantId, settlementId, status: "OPEN" }, select: { id: true } });
    },

    /** Every dispute on these settlements, newest first. */
    forSettlements(settlementIds: string[]) {
      if (!settlementIds.length) return Promise.resolve([]);
      return db.settlementDispute.findMany({ where: { tenantId, settlementId: { in: settlementIds } }, orderBy: { raisedAt: "desc" }, select: DISPUTE_SELECT });
    },
  };
}
export type SettlementDisputesRepo = ReturnType<typeof settlementDisputesRepo>;
