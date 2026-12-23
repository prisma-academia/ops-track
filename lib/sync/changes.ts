import { z } from "zod";
import type { PriceControl, Pump, ShiftLog, StationDay, Tank } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import type { TenantActor } from "@/lib/auth/permissions";
import { requireDayRead, serialiseDay } from "@/lib/station/day-api";
import { purgedThrough } from "./retention";

/**
 * ARCH-009 (`08` §8): what a station app needs to work offline, and what
 * changed since it last pulled. Without `since` the station's current state
 * comes back as a snapshot with a cursor; with `since` only the entities
 * touched after that cursor, in commit order, a page at a time.
 *
 * The cursor is the id of the `sync_changes` row last delivered. Database
 * triggers write those rows at commit under a per-tenant lock, so a later
 * commit always gets a larger id and paging never skips one.
 */

export const SYNC_ENTITIES = ["tank", "pump", "nozzle", "price", "station_day", "shift"] as const;
export type SyncEntity = (typeof SYNC_ENTITIES)[number];

export const ChangesQuery = z.object({
  stationId: z.string().trim().min(1).max(64),
  /** The cursor from the last pull. Leave out for a full snapshot. */
  since: z.string().trim().max(20).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(200),
});

export type SyncChangeOut = { entity: SyncEntity; id: string; op: "upsert" | "delete"; data?: unknown };
export type ChangesPage = { mode: "snapshot" | "changes"; changes: SyncChangeOut[]; cursor: string; hasMore: boolean };

/** Shift history the snapshot carries besides open shifts. */
const SNAPSHOT_SHIFT_DAYS = 3;
const SNAPSHOT_DAYS = 14;

const n = (v: unknown) => (v === null || v === undefined ? null : Number(v));
const isoDay = (d: Date) => d.toISOString().slice(0, 10);

function parseCursor(since: string): bigint {
  if (!/^\d{1,19}$/.test(since)) throw new DomainError(400, "invalid_cursor", "That sync cursor isn't valid. Pull a fresh snapshot (leave out since).");
  return BigInt(since);
}

export async function syncChanges(actor: TenantActor, q: z.infer<typeof ChangesQuery>): Promise<ChangesPage> {
  requireDayRead(actor);
  const station = await prisma.station.findFirst({ where: { id: q.stationId, tenantId: actor.tenantId }, select: { id: true } });
  if (!station) throw new DomainError(404, "not_found", "Station not found.");
  const purged = await purgedThrough();
  if (q.since === undefined) return snapshot(actor, station.id, purged);
  const after = parseCursor(q.since);
  // The log before this point was purged (retention): the device must start again from a snapshot.
  if (after < purged) throw new DomainError(410, "cursor_expired", "This device hasn't synced for too long. Pull a fresh snapshot (leave out since).");
  return changesSince(actor, station.id, after, q.limit);
}

async function snapshot(actor: TenantActor, stationId: string, purged: bigint): Promise<ChangesPage> {
  // Cursor first: anything that commits while we read comes again in the next pull (upserts are safe to repeat).
  const lastRow = await prisma.syncChange.findFirst({ where: { tenantId: actor.tenantId }, orderBy: { id: "desc" }, select: { id: true } });
  // Never hand out a cursor below the purge line, or the next pull would be refused.
  const last = lastRow && lastRow.id > purged ? lastRow : purged > BigInt(0) ? { id: purged } : null;
  const shiftCutoff = new Date(Date.now() - SNAPSHOT_SHIFT_DAYS * 86_400_000);
  const [tanks, pumps, nozzles, prices, days, shifts] = await Promise.all([
    prisma.tank.findMany({ where: { tenantId: actor.tenantId, stationId }, orderBy: { name: "asc" } }),
    prisma.pump.findMany({ where: { tenantId: actor.tenantId, stationId }, orderBy: { name: "asc" } }),
    prisma.nozzle.findMany({ where: { tenantId: actor.tenantId, pump: { stationId } }, include: { pump: { select: { stationId: true } } }, orderBy: { name: "asc" } }),
    prisma.priceControl.findMany({ where: { tenantId: actor.tenantId, stationId }, orderBy: { effectiveFrom: "desc" } }),
    prisma.stationDay.findMany({ where: { tenantId: actor.tenantId, stationId }, orderBy: { businessDate: "desc" }, take: SNAPSHOT_DAYS }),
    prisma.shiftLog.findMany({
      where: { tenantId: actor.tenantId, nozzle: { pump: { stationId } }, OR: [{ closingMeter: null }, { shiftDate: { gte: shiftCutoff } }] },
      orderBy: { createdAt: "asc" },
    }),
  ]);
  // Prices: the one in force per product, plus any scheduled for later.
  const now = Date.now();
  const inForce = new Set<string>();
  const livePrices = prices.filter((p) => {
    if (p.effectiveFrom.getTime() > now) return true;
    if (inForce.has(p.productType)) return false;
    inForce.add(p.productType);
    return true;
  });
  const changes: SyncChangeOut[] = [
    ...tanks.map((r) => upsert("tank", r.id, tankView(r))),
    ...pumps.map((r) => upsert("pump", r.id, pumpView(r))),
    ...nozzles.map((r) => upsert("nozzle", r.id, nozzleView(r))),
    ...livePrices.map((r) => upsert("price", r.id, priceView(r))),
    ...days.map((r) => upsert("station_day", r.id, dayView(r, actor))),
    ...shifts.map((r) => upsert("shift", r.id, shiftView(r))),
  ];
  return { mode: "snapshot", changes, cursor: last ? String(last.id) : "0", hasMore: false };
}

async function changesSince(actor: TenantActor, stationId: string, after: bigint, limit: number): Promise<ChangesPage> {
  const rows = await prisma.syncChange.findMany({
    // A delete of a nozzle or shift whose pump went with it has no station; send it to every station (ids are unique).
    where: { tenantId: actor.tenantId, id: { gt: after }, OR: [{ stationId }, { stationId: null, op: "delete" }] },
    orderBy: { id: "asc" },
    take: limit + 1,
  });
  const hasMore = rows.length > limit;
  const page = rows.slice(0, limit);
  const cursor = page.length ? String(page[page.length - 1].id) : String(after);

  // Many writes to one row collapse to its state now, placed at its last change.
  const latest = new Map<string, { entity: SyncEntity; id: string; op: string }>();
  for (const r of page) {
    const key = `${r.entity}:${r.entityId}`;
    latest.delete(key);
    latest.set(key, { entity: r.entity as SyncEntity, id: r.entityId, op: r.op });
  }
  const ids = (e: SyncEntity) => [...latest.values()].filter((c) => c.entity === e && c.op !== "delete").map((c) => c.id);
  const tenantId = actor.tenantId;
  const [tanks, pumps, nozzles, prices, days, shifts] = await Promise.all([
    prisma.tank.findMany({ where: { tenantId, stationId, id: { in: ids("tank") } } }),
    prisma.pump.findMany({ where: { tenantId, stationId, id: { in: ids("pump") } } }),
    prisma.nozzle.findMany({ where: { tenantId, pump: { stationId }, id: { in: ids("nozzle") } }, include: { pump: { select: { stationId: true } } } }),
    prisma.priceControl.findMany({ where: { tenantId, stationId, id: { in: ids("price") } } }),
    prisma.stationDay.findMany({ where: { tenantId, stationId, id: { in: ids("station_day") } } }),
    prisma.shiftLog.findMany({ where: { tenantId, nozzle: { pump: { stationId } }, id: { in: ids("shift") } } }),
  ]);
  const views = new Map<string, unknown>();
  for (const r of tanks) views.set(`tank:${r.id}`, tankView(r));
  for (const r of pumps) views.set(`pump:${r.id}`, pumpView(r));
  for (const r of nozzles) views.set(`nozzle:${r.id}`, nozzleView(r));
  for (const r of prices) views.set(`price:${r.id}`, priceView(r));
  for (const r of days) views.set(`station_day:${r.id}`, dayView(r, actor));
  for (const r of shifts) views.set(`shift:${r.id}`, shiftView(r));

  const changes: SyncChangeOut[] = [];
  for (const [key, c] of latest) {
    const view = c.op === "delete" ? undefined : views.get(key);
    // Gone since (or moved to another station): the device should drop it.
    changes.push(view === undefined ? { entity: c.entity, id: c.id, op: "delete" } : upsert(c.entity, c.id, view));
  }
  return { mode: "changes", changes, cursor, hasMore };
}

const upsert = (entity: SyncEntity, id: string, data: unknown): SyncChangeOut => ({ entity, id, op: "upsert", data });



function tankView(r: Tank) {
  return { id: r.id, stationId: r.stationId, name: r.name, productType: r.productType, capacity: n(r.capacity), currentLiters: n(r.currentLiters), status: r.status };
}
function pumpView(r: Pump) {
  return { id: r.id, stationId: r.stationId, tankId: r.tankId, name: r.name, status: r.status };
}
function nozzleView(r: { id: string; pumpId: string; name: string; status: string; pump: { stationId: string } }) {
  return { id: r.id, stationId: r.pump.stationId, pumpId: r.pumpId, name: r.name, status: r.status };
}
function priceView(r: PriceControl) {
  return { id: r.id, stationId: r.stationId, productType: r.productType, pricePerLiter: n(r.pricePerLiter), effectiveFrom: r.effectiveFrom };
}
function dayView(r: StationDay, actor: TenantActor) {
  const d = serialiseDay(r, actor);
  return { id: d.id, stationId: d.stationId, businessDate: d.businessDate, status: d.status, version: d.version, submittedAt: d.submittedAt, approvedAt: d.approvedAt, note: d.note, actions: d.actions };
}
function shiftView(r: ShiftLog) {
  return { id: r.id, nozzleId: r.nozzleId, attendantId: r.attendantId, openingMeter: n(r.openingMeter), closingMeter: n(r.closingMeter), litersSold: n(r.litersSold), shiftDate: isoDay(r.shiftDate), closedAt: r.closedAt };
}
