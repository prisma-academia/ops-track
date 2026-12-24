/**
 * PERF-002: station-day steps shared by the scenarios (open, tenders by sync,
 * close by sync). Paths follow app/api/tenant/stations/[id]/days and
 * app/api/tenant/sync/commands.
 */
import { Counter } from "k6/metrics";
import { commandId, dataOf, get, post } from "./api.js";

export const syncOutcomes = new Counter("sync_outcomes");

const METHODS = ["CASH", "CASH", "CASH", "POS", "POS", "TRANSFER"];

/** Open today's day (idempotent: an open day comes back as is). */
export function openDay(session, stationId) {
  const res = post(session, `/api/tenant/stations/${stationId}/days`, {}, "/api/tenant/stations/:id/days [open]", "write");
  return res.status === 200 ? dataOf(res) : null;
}

export function listDays(session, stationId) {
  return get(session, `/api/tenant/stations/${stationId}/days`, "/api/tenant/stations/:id/days", "read");
}

/** Send a sync batch and count each command's outcome (applied, duplicate, conflict, rejected). */
export function syncBatch(session, commands) {
  const res = post(session, "/api/tenant/sync/commands", { deviceId: `k6-${session.slug}`, commands }, "/api/tenant/sync/commands", "sync");
  const data = dataOf(res);
  const results = (data && (data.results || data)) || [];
  if (Array.isArray(results)) for (const r of results) syncOutcomes.add(1, { status: String(r.status), type: String(r.type) });
  return res;
}

/** `count` tender.add commands for a day, in batches of at most 50 (the sync API's cap). */
export function addTenders(session, stationId, dayId, count) {
  for (let start = 0; start < count; start += 50) {
    const commands = [];
    for (let i = start; i < Math.min(count, start + 50); i++) {
      commands.push({
        clientCommandId: commandId("t", i),
        type: "tender.add",
        occurredAt: new Date().toISOString(),
        payload: { stationId, dayId, method: METHODS[i % METHODS.length], amount: 1000 + ((i * 7919) % 90000) },
      });
    }
    syncBatch(session, commands);
  }
}

/** start_close then submit, as one batch. Submission rules may reject it (no dips); that is counted, not failed. */
export function closeDay(session, day) {
  return syncBatch(session, [
    { clientCommandId: commandId("c", 0), type: "day.transition", payload: { dayId: day.id, action: "start_close", expectedVersion: day.version } },
    { clientCommandId: commandId("c", 1), type: "day.transition", payload: { dayId: day.id, action: "submit", expectedVersion: day.version + 1, reason: "k6 synthetic close" } },
  ]);
}

/** A screen's worth of back-office reads for one tenant. */
export function browse(session, stationId) {
  get(session, "/api/tenant/stations?page=1&take=20", "/api/tenant/stations", "read");
  get(session, "/api/tenant/kpis", "/api/tenant/kpis", "read");
  get(session, "/api/tenant/exceptions?page=1&take=20", "/api/tenant/exceptions", "read");
  if (stationId) listDays(session, stationId);
}
