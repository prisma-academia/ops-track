import { prisma } from "@/lib/db/client";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { notifyInApp } from "@/lib/notifications/in-app";

/** STN-001: outbox events from station-day transitions. */
export const STATION_DAY_EVENTS = ["StationDayOpened", "StationDaySubmitted", "StationDayApproved", "StationDayReturned", "StationDayReopened", "StationDayLocked"] as const;

type Payload = { stationId: string; businessDate: string };
const fmt = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString("en-NG", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" });

/** Tell approvers a day awaits review, and the submitter when it comes back. Platform context. */
export async function notifyStationDay(event: { type: string; tenantId: string | null; aggregateId: string; payload: unknown }) {
  if (!event.tenantId) return;
  if (event.type !== "StationDaySubmitted" && event.type !== "StationDayReturned") return;
  const { stationId, businessDate } = event.payload as Payload;
  const [day, station] = await Promise.all([
    prisma.stationDay.findUnique({ where: { id: event.aggregateId }, select: { submittedById: true, note: true } }),
    prisma.station.findUnique({ where: { id: stationId }, select: { name: true } }),
  ]);
  if (!day || !station) return;
  const when = fmt(businessDate);
  if (event.type === "StationDaySubmitted") {
    const approvers = await prisma.tenantUser.findMany({
      where: {
        tenantId: event.tenantId,
        status: "ACTIVE",
        id: { not: day.submittedById ?? undefined },
        OR: [{ isOwner: true }, { stationPermissions: { has: PERMISSIONS.TENANT_STATION_DAY_APPROVE.key } }],
      },
      select: { id: true },
    });
    await notifyInApp({
      tenantId: event.tenantId,
      module: "STATION",
      title: `${station.name}: ${when} is ready for review`,
      body: `The station day for ${when} has been submitted. Review the totals, verify payments and approve or return it.`,
      userIds: approvers.map((a) => a.id),
    });
  } else if (day.submittedById) {
    await notifyInApp({
      tenantId: event.tenantId,
      module: "STATION",
      title: `${station.name}: ${when} was returned`,
      body: `The reviewer returned the station day for ${when}.${day.note ? ` Reason: ${day.note}` : ""} Fix it and submit again.`,
      userIds: [day.submittedById],
    });
  }
}
