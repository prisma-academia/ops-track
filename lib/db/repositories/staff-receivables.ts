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
  };
}

export type StaffReceivablesRepo = ReturnType<typeof staffReceivablesRepo>;
