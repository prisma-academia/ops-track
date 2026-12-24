import type { TankReadingKind } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { getTenantPolicy, modeFor, type TenantPolicyDoc } from "@/lib/tenant/policy";
import { businessDateOf, DEFAULT_TIME_ZONE, fromDbDate, toDbDate, type BusinessDate } from "@/lib/shared/time";
import { dayWindow } from "./day";
import { meterSummary } from "./meters";

/**
 * STN-002 (TankSession v2, US-3.1): every physical tank reading lands in one
 * table, whichever screen took it (session opening, interim or end-of-day
 * closing, routine dip), with the cm, water and temperature it was worked out
 * from. A station's readings for a business date, per tank, are the day's
 * tank sheet:
 *
 *   opening + receipts ± transfers − meter sales = book;   closing dip − book = variance
 *
 * The legacy session tables still drive sales; this is the per-day view the
 * station day and the reviewer read.
 */

export type ReadingSource = "DippingSession" | "DippingClosing" | "TankDipping";

export type MeasuredDip = {
  dipCm: number;
  waterCm?: number | null;
  temperatureC?: number | null;
  waterLiters: number;
  liters15: number;
  chartId: string;
};

type Db = Pick<typeof prisma, "tankReading">;

/** Record (or re-record, on a replayed request) the reading behind a dip. */
export async function recordReading(
  db: Db,
  input: {
    tenantId: string;
    stationId: string;
    tankId: string;
    kind: TankReadingKind;
    sourceType: ReadingSource;
    sourceId: string;
    liters: number;
    measured?: MeasuredDip | null;
    recordedById?: string | null;
    recordedAt?: Date;
    timeZone: string;
    /** The business date the reading belongs to, when it isn't the day it was recorded (a back-filled report). */
    businessDate?: BusinessDate;
  },
) {
  const at = input.recordedAt ?? new Date();
  const m = input.measured;
  const data = {
    kind: input.kind,
    liters: input.liters,
    dipCm: m ? m.dipCm : null,
    waterCm: m ? (m.waterCm ?? null) : null,
    waterLiters: m ? m.waterLiters : null,
    temperatureC: m ? (m.temperatureC ?? null) : null,
    liters15: m ? m.liters15 : null,
    strappingChartId: m ? m.chartId : null,
  };
  return db.tankReading.upsert({
    where: { sourceType_sourceId: { sourceType: input.sourceType, sourceId: input.sourceId } },
    create: {
      tenantId: input.tenantId,
      stationId: input.stationId,
      tankId: input.tankId,
      businessDate: toDbDate(input.businessDate ?? businessDateOf(at, input.timeZone)),
      sourceType: input.sourceType,
      sourceId: input.sourceId,
      recordedById: input.recordedById ?? null,
      recordedAt: at,
      ...data,
    },
    update: data,
  });
}

/**
 * STN-002: the legacy daily stock report (`POST /stations/[id]/stock-reports`)
 * records its tank dippings as TankDipping rows for the report date. A MORNING
 * dip is that day's opening reading and an EVENING dip its closing, so the
 * report shows on the day's tank sheet like any other reading. Litres only:
 * the legacy form has no cm entry.
 */
export async function recordStockReportReadings(
  db: Db,
  input: {
    tenantId: string;
    stationId: string;
    reportDate: Date;
    dippings: { id: string; tankId: string; shift: string | null; dippingLiters: unknown }[];
    recordedById: string;
  },
) {
  const businessDate = fromDbDate(input.reportDate);
  for (const d of input.dippings) {
    await recordReading(db, {
      tenantId: input.tenantId,
      stationId: input.stationId,
      tankId: d.tankId,
      kind: d.shift === "EVENING" ? "CLOSING" : "OPENING",
      sourceType: "TankDipping",
      sourceId: d.id,
      liters: Number(d.dippingLiters),
      recordedById: input.recordedById,
      timeZone: DEFAULT_TIME_ZONE,
      businessDate,
    });
  }
}

/** A correction in litres replaces the reading's litres; the cm it came from no longer applies. */
export async function correctReadingLiters(db: Db, sourceType: ReadingSource, sourceId: string, liters: number) {
  await db.tankReading.updateMany({
    where: { sourceType, sourceId, NOT: { liters } },
    data: { liters, dipCm: null, waterCm: null, waterLiters: null, temperatureC: null, liters15: null, strappingChartId: null },
  });
}

/** STN-002: a correction entered in cm: the reading takes the new litres and the cm, water and temperature behind them. */
export async function correctReadingMeasured(db: Db, sourceType: ReadingSource, sourceId: string, liters: number, m: MeasuredDip) {
  await db.tankReading.updateMany({
    where: { sourceType, sourceId },
    data: { liters, dipCm: m.dipCm, waterCm: m.waterCm ?? null, waterLiters: m.waterLiters, temperatureC: m.temperatureC ?? null, liters15: m.liters15, strappingChartId: m.chartId },
  });
}

/** The kind of reading a session closing is. */
export const closingKind = (reason: string): TankReadingKind => (reason === "END_OF_DAY" ? "CLOSING" : "INTERIM");

const n = (v: unknown) => (v == null ? null : Number(v));
const r2 = (v: number) => Math.round(v * 100) / 100;

/**
 * STN-002: a waybill discharge's before and after dips are readings on the
 * day's sheet too. They come from WaybillDipping (the receipt flow) rather
 * than tank_readings, so they never become the day's opening or closing; the
 * litres they add are already in `receipts` (DELIVERY movements).
 */
export type DischargeReadingKind = "DISCHARGE_BEFORE" | "DISCHARGE_AFTER";

export type SheetReading = {
  id: string;
  kind: TankReadingKind | DischargeReadingKind;
  /** Discharge readings only: the waybill the product came on. */
  waybillNumber?: string | null;
  liters: number;
  dipCm: number | null;
  waterCm: number | null;
  waterLiters: number | null;
  temperatureC: number | null;
  liters15: number | null;
  recordedAt: string;
};

export type TankSheetLine = {
  tankId: string;
  name: string;
  product: string;
  /** First opening reading of the day, or the last reading before it when none was taken (carried). */
  opening: number | null;
  openingCarried: boolean;
  opening15: number | null;
  receipts: number;
  /** INV-003: net litres moved by inter-station transfers (in − out); counted like receipts. */
  transfers: number;
  /** Last end-of-day reading, or the last reading of the day when the tank wasn't closed (final = false). */
  closing: number | null;
  closingFinal: boolean;
  closing15: number | null;
  /** opening + receipts − closing. */
  dipSales: number | null;
  meterSales: number;
  /** opening + receipts − meter sales; null without meter readings. */
  book: number | null;
  /** closing − book (negative = less in the tank than the book says). */
  variance: number | null;
  variancePct: number | null;
  tolerancePct: number;
  withinTolerance: boolean | null;
  readings: SheetReading[];
};

export type TankSheet = { businessDate: string; mode: TenantPolicyDoc["measurementMode"]; tanks: TankSheetLine[] };

/** The day's tank sheet for a station: readings per tank and the book/variance they give. */
export async function tankSheet(tenantId: string, stationId: string, day: BusinessDate | string): Promise<TankSheet> {
  const policy = await getTenantPolicy(tenantId);
  const { start, end } = dayWindow(day, policy.timezone);
  const date = toDbDate(day as BusinessDate);
  const [tanks, readings, receipts, meters, transfers] = await Promise.all([
    prisma.tank.findMany({ where: { tenantId, stationId, status: "ACTIVE" }, select: { id: true, name: true, productType: true }, orderBy: { name: "asc" } }),
    prisma.tankReading.findMany({ where: { tenantId, stationId, businessDate: date }, orderBy: { recordedAt: "asc" } }),
    prisma.stockMovement.groupBy({
      by: ["tankId"],
      where: { tenantId, stationId, movementType: "DELIVERY", affectsBook: true, recordedAt: { gte: start, lt: end } },
      _sum: { quantity: true },
    }),
    meterSummary(tenantId, stationId, date),
    prisma.stockMovement.groupBy({
      by: ["tankId"],
      where: { tenantId, stationId, movementType: "TRANSFER", affectsBook: true, recordedAt: { gte: start, lt: end } },
      _sum: { quantity: true },
    }),
  ]);
  const tankIds = tanks.map((t) => t.id);
  const [before, discharges] = tankIds.length
    ? await Promise.all([
        prisma.tankReading.findMany({
          where: { tenantId, tankId: { in: tankIds }, businessDate: { lt: date } },
          orderBy: { recordedAt: "desc" },
          distinct: ["tankId"],
          select: { tankId: true, liters: true, liters15: true },
        }),
        // STN-002: discharge dips taken on this business date (before-dip by when it
        // was recorded, after-dip by when the product went in, as INV-002 times receipts).
        prisma.waybillDipping.findMany({
          where: {
            tenantId,
            tankId: { in: tankIds },
            OR: [{ createdAt: { gte: start, lt: end } }, { dischargedAt: { gte: start, lt: end } }],
          },
          select: { id: true, tankId: true, beforeLiters: true, afterLiters: true, createdAt: true, dischargedAt: true, waybill: { select: { number: true } } },
        }),
      ])
    : [[], []];
  const dischargeReadings = dischargeSheetReadings(discharges, start, end);
  const carried = new Map(before.map((b) => [b.tankId, b]));
  const received = new Map(receipts.map((r) => [r.tankId, Number(r._sum.quantity ?? 0)]));
  const moved = new Map(transfers.map((r) => [r.tankId, Number(r._sum.quantity ?? 0)]));
  const limits = policy.tolerances.stockVariancePct as Record<string, number>;

  const lines: TankSheetLine[] = tanks.map((t) => {
    const mine = readings.filter((r) => r.tankId === t.id);
    const openingRow = mine.find((r) => r.kind === "OPENING") ?? null;
    const prev = carried.get(t.id);
    const opening = openingRow ? Number(openingRow.liters) : prev ? Number(prev.liters) : null;
    const closings = mine.filter((r) => r.kind === "CLOSING");
    const closingRow = closings[closings.length - 1] ?? mine[mine.length - 1] ?? null;
    const closing = closingRow ? Number(closingRow.liters) : null;
    const rec = r2(received.get(t.id) ?? 0);
    const xfer = r2(moved.get(t.id) ?? 0);
    const meterSales = meters.byTank[t.id] ?? 0;
    const dipSales = opening !== null && closing !== null ? r2(opening + rec + xfer - closing) : null;
    const book = opening !== null && meterSales > 0 ? r2(opening + rec + xfer - meterSales) : null;
    const variance = book !== null && closing !== null ? r2(closing - book) : null;
    const variancePct = variance !== null && meterSales > 0 ? r2((variance / meterSales) * 100) : null;
    const tolerancePct = limits[t.productType] ?? 0.5;
    return {
      tankId: t.id,
      name: t.name,
      product: t.productType,
      opening,
      openingCarried: !openingRow && opening !== null,
      opening15: openingRow ? n(openingRow.liters15) : prev ? n(prev.liters15) : null,
      receipts: rec,
      transfers: xfer,
      closing,
      closingFinal: closingRow?.kind === "CLOSING",
      closing15: closingRow ? n(closingRow.liters15) : null,
      dipSales,
      meterSales,
      book,
      variance,
      variancePct,
      tolerancePct,
      withinTolerance: variancePct === null ? null : Math.abs(variancePct) <= tolerancePct,
      readings: [
        ...mine.map((r): SheetReading => ({
          id: r.id,
          kind: r.kind,
          liters: Number(r.liters),
          dipCm: n(r.dipCm),
          waterCm: n(r.waterCm),
          waterLiters: n(r.waterLiters),
          temperatureC: n(r.temperatureC),
          liters15: n(r.liters15),
          recordedAt: r.recordedAt.toISOString(),
        })),
        ...(dischargeReadings.get(t.id) ?? []),
      ].sort((a, b) => a.recordedAt.localeCompare(b.recordedAt)),
    };
  });
  return { businessDate: String(day), mode: modeFor(policy, stationId), tanks: lines };
}

/**
 * STN-002: waybill discharge dips as sheet readings, per tank. The before-dip
 * counts when it was recorded and the after-dip when the product went in
 * (`dischargedAt`, falling back to the row's time for old rows); each is kept
 * only when it falls inside the day's window. Litres only (the receipt flow
 * takes no cm yet).
 */
export function dischargeSheetReadings(
  rows: { id: string; tankId: string; beforeLiters: unknown; afterLiters: unknown; createdAt: Date; dischargedAt: Date | null; waybill?: { number: string | null } | null }[],
  start: Date,
  end: Date,
): Map<string, SheetReading[]> {
  const inDay = (d: Date) => d >= start && d < end;
  const out = new Map<string, SheetReading[]>();
  const push = (tankId: string, r: SheetReading) => out.set(tankId, [...(out.get(tankId) ?? []), r]);
  const blank = { dipCm: null, waterCm: null, waterLiters: null, temperatureC: null, liters15: null };
  for (const d of rows) {
    const waybillNumber = d.waybill?.number ?? null;
    if (inDay(d.createdAt)) {
      push(d.tankId, { id: `${d.id}:before`, kind: "DISCHARGE_BEFORE", waybillNumber, liters: Number(d.beforeLiters), ...blank, recordedAt: d.createdAt.toISOString() });
    }
    const afterAt = d.dischargedAt ?? d.createdAt;
    if (d.afterLiters != null && inDay(afterAt)) {
      push(d.tankId, { id: `${d.id}:after`, kind: "DISCHARGE_AFTER", waybillNumber, liters: Number(d.afterLiters), ...blank, recordedAt: afterAt.toISOString() });
    }
  }
  return out;
}

/** The tank sheet of one station day (404 when the day isn't the station's). */
export async function dayTankSheet(tenantId: string, stationId: string, dayId: string) {
  const day = await prisma.stationDay.findFirst({ where: { id: dayId, tenantId, stationId }, select: { businessDate: true } });
  if (!day) throw new DomainError(404, "not_found", "Station day not found.");
  return tankSheet(tenantId, stationId, day.businessDate.toISOString().slice(0, 10));
}
