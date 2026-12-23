import { DomainError } from "@/lib/api/domain-error";
import type { TenantScope } from "./scope";

/**
 * ARCH-003: the station day (STN-001) as its routes read it: recent days,
 * one day, its exceptions, its history with who did what, and its tenders.
 */
export function stationDaysRepo(scope: TenantScope) {
  const { db, tenantId } = scope;

  return {
    /** The last 60 days, newest first. */
    recent(stationId: string) {
      return db.stationDay.findMany({ where: { tenantId, stationId }, orderBy: { businessDate: "desc" }, take: 60 });
    },

    async require(stationId: string, dayId: string) {
      const day = await db.stationDay.findFirst({ where: { id: dayId, tenantId, stationId } });
      if (!day) throw new DomainError(404, "not_found", "Station day not found.");
      return day;
    },

    /** The day's exceptions (tickets raised against it), oldest first. */
    exceptions(dayId: string) {
      return db.ticket.findMany({
        where: { tenantId, stationDayId: dayId },
        orderBy: { createdAt: "asc" },
        select: { id: true, category: true, title: true, description: true, status: true, remark: true },
      });
    },

    /** Every state change of the day, with the name of the person who made it. */
    async history(dayId: string) {
      const history = await db.stateTransition.findMany({ where: { tenantId, aggregateType: "StationDay", aggregateId: dayId }, orderBy: { createdAt: "asc" } });
      const people = await db.tenantUser.findMany({
        where: { tenantId, id: { in: history.map((h) => h.actorId).filter((x): x is string => !!x) } },
        select: { id: true, firstName: true, lastName: true, email: true },
      });
      const name = new Map(people.map((p) => [p.id, [p.firstName, p.lastName].filter(Boolean).join(" ") || p.email]));
      return history.map((h) => ({ action: h.action, from: h.fromState, to: h.toState, reason: h.reason, at: h.createdAt, by: h.actorId ? (name.get(h.actorId) ?? "Former user") : "System" }));
    },

    /** STN-004: the day's tenders, amounts as numbers. */
    async tenders(stationId: string, dayId: string) {
      const day = await db.stationDay.findFirst({ where: { id: dayId, tenantId, stationId }, select: { id: true } });
      if (!day) throw new DomainError(404, "not_found", "Station day not found.");
      const rows = await db.stationDayTender.findMany({ where: { dayId: day.id }, orderBy: { createdAt: "asc" } });
      return rows.map((r) => ({ ...r, amount: Number(r.amount) }));
    },
  };
}

export type StationDaysRepo = ReturnType<typeof stationDaysRepo>;
