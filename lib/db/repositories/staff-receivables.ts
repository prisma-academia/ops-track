import type { StaffRepaymentMethod } from "@/lib/generated/prisma/client";
import type { TenantScope } from "./scope";

/**
 * EXC-001 (US-4.4): staff receivables per attendant. Reads for charging a
 * cash shortage to a named staff member and for the register of what each
 * person owes. Every query carries the scope's tenantId.
 */
export function staffReceivablesRepo(scope: TenantScope) {
  const { db, tenantId } = scope;

  return {
    /** The exception being charged, with what its source says about the shortage. */
    ticket(ticketId: string) {
      return db.ticket.findFirst({
        where: { id: ticketId, tenantId },
        select: { id: true, category: true, sourceKey: true, stationId: true },
      });
    },

    /** A station day's stored summary (the tenders' short/over lives there). */
    daySummary(dayId: string) {
      return db.stationDay.findFirst({ where: { id: dayId, tenantId }, select: { summary: true } });
    },

    /** A shift handover's counted-minus-expected difference and who handed over. */
    handover(handoverId: string) {
      return db.shiftHandover.findFirst({ where: { id: handoverId, tenantId }, select: { difference: true, fromUserId: true } });
    },

    /** An active member of the workspace, or null. */
    activeUser(userId: string) {
      return db.tenantUser.findFirst({ where: { id: userId, tenantId, status: "ACTIVE" }, select: { id: true } });
    },

    /** Stations the register covers: the scope chip's organisation, or one station. */
    stations(filter: { orgId?: string | null; stationId?: string | null }) {
      return db.station.findMany({
        where: { tenantId, ...(filter.orgId ? { organizationId: filter.orgId } : {}), ...(filter.stationId ? { id: filter.stationId } : {}) },
        select: { id: true, name: true },
        orderBy: { name: "asc" },
      });
    },

    /** Shortages charged to staff, newest first, resolved (awaiting verification) or verified. */
    charged(filter: { from?: Date | null; to?: Date | null; stationIds?: string[] | null; userId?: string | null }) {
      return db.ticket.findMany({
        where: {
          tenantId,
          resolutionType: "STAFF_RECEIVABLE",
          chargedToId: filter.userId ? filter.userId : { not: null },
          status: { in: ["RESOLVED", "CLOSED"] },
          ...(filter.stationIds ? { stationId: { in: filter.stationIds } } : {}),
          ...(filter.from || filter.to ? { resolvedAt: { ...(filter.from ? { gte: filter.from } : {}), ...(filter.to ? { lt: filter.to } : {}) } } : {}),
        },
        orderBy: { resolvedAt: "desc" },
        take: 2000,
        select: {
          id: true,
          title: true,
          status: true,
          chargedAmount: true,
          resolvedAt: true,
          closedAt: true,
          station: { select: { id: true, name: true } },
          chargedTo: { select: { id: true, firstName: true, lastName: true, email: true, status: true } },
        },
      });
    },

    /** R2-2: everything ever charged to these people (resolved or verified), per person. */
    chargedTotals(userIds: string[]) {
      return db.ticket.groupBy({
        by: ["chargedToId"],
        where: { tenantId, resolutionType: "STAFF_RECEIVABLE", status: { in: ["RESOLVED", "CLOSED"] }, chargedToId: { in: userIds } },
        _sum: { chargedAmount: true },
      });
    },

    /** R2-2: everything ever repaid by these people, per person. */
    repaidTotals(userIds: string[]) {
      return db.staffReceivableRepayment.groupBy({ by: ["userId"], where: { tenantId, userId: { in: userIds } }, _sum: { amount: true } });
    },

    /** R2-2: repayments recorded in a period (by the day paid), newest first. */
    repayments(filter: { from: Date; to: Date; userIds?: string[] | null }) {
      return db.staffReceivableRepayment.findMany({
        where: { tenantId, paidOn: { gte: filter.from, lte: filter.to }, ...(filter.userIds ? { userId: { in: filter.userIds } } : {}) },
        orderBy: [{ paidOn: "desc" }, { createdAt: "desc" }],
        take: 2000,
        select: {
          id: true,
          userId: true,
          amount: true,
          paidOn: true,
          method: true,
          note: true,
          journalId: true,
          createdAt: true,
          station: { select: { id: true, name: true } },
          user: { select: { id: true, firstName: true, lastName: true, email: true, status: true } },
        },
      });
    },

    /** A member of the workspace (any status: people who left can still pay back), or null. */
    member(userId: string) {
      return db.tenantUser.findFirst({ where: { id: userId, tenantId }, select: { id: true, firstName: true, lastName: true, email: true, status: true } });
    },

    /** One station of the workspace, or null. */
    station(stationId: string) {
      return db.station.findFirst({ where: { id: stationId, tenantId }, select: { id: true, name: true } });
    },

    createRepayment(data: { userId: string; stationId: string | null; amount: string; paidOn: Date; method: StaffRepaymentMethod; note: string | null; recordedById: string }) {
      return db.staffReceivableRepayment.create({ data: { tenantId, ...data } });
    },

    setRepaymentJournal(id: string, journalId: string) {
      return db.staffReceivableRepayment.update({ where: { id, tenantId }, data: { journalId } });
    },
  };
}

export type StaffReceivablesRepo = ReturnType<typeof staffReceivablesRepo>;
