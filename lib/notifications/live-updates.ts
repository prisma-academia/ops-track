import { publishLiveUpdate } from "./live";

/**
 * NOT-006 follow-up: outbox subscriber "live-station-day". A station-day
 * transition becomes an `update` hint on every open stream of the tenant, so
 * Today, the Command Center and the day screens can refresh without polling.
 * Best effort: a hint that is lost only means the screen refreshes later.
 */
const STATUS_OF: Record<string, string> = {
  StationDayOpened: "OPEN",
  StationDaySubmitted: "SUBMITTED",
  StationDayApproved: "APPROVED",
  StationDayReturned: "RETURNED",
  StationDayReopened: "REOPENED",
  StationDayLocked: "LOCKED",
};

export async function publishStationDayLive(event: { type: string; tenantId: string | null; aggregateId: string }): Promise<void> {
  if (!event.tenantId || !event.aggregateId) return;
  await publishLiveUpdate(event.tenantId, { kind: "station_day", id: event.aggregateId, status: STATUS_OF[event.type] ?? null });
}
