import { z } from "zod";
import type { GeneratorLog, GeneratorRunReason, Prisma } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { assertOrgAccess } from "@/lib/auth/org-scope";
import { hasPermission, PERMISSIONS, type TenantActor } from "@/lib/auth/permissions";
import { addDays, businessDateOf, businessDayWindow, toDbDate, type BusinessDate } from "@/lib/shared/time";
import { getTenantPolicy } from "@/lib/tenant/policy";
import { csvCell, generatorMonthFigures, monthDays, runHours, type MonthFigures } from "./generator-math";

/**
 * STN-013 (`todov1/13` S8): generators and the power log per station.
 *
 * A station keeps a list of generators. Staff log each run (start and stop,
 * hour-meter readings, why it ran), every refuel (litres and cost, optionally
 * linked to the generator-fuel expense that paid for it) and standalone meter
 * readings. Hours come from the hour meter when both readings are there, else
 * from the clock. The monthly report adds it up per generator and station:
 * hours, outage hours, litres, litres per hour against the expected burn,
 * power cost and power cost per litre of fuel sold.
 */

export const RUN_REASONS = ["GRID_OUTAGE", "SCHEDULED", "TEST", "MAINTENANCE", "OTHER"] as const satisfies readonly GeneratorRunReason[];
/** A run longer than this is almost always a wrong date. */
const MAX_RUN_HOURS = 72;
/** Entries may be up to this far ahead of the server clock (device skew). */
const FUTURE_SLACK_MS = 5 * 60_000;

const meter = z.coerce.number().min(0).max(10_000_000);
const at = z.coerce.date();
const text = (max: number) => z.string().trim().max(max).optional().nullable();

export const GeneratorInput = z.object({
  name: z.string().trim().min(1).max(60),
  ratingKva: z.coerce.number().positive().max(100_000).optional().nullable(),
  fuel: z.enum(["DIESEL", "PETROL", "GAS"]).optional(),
  expectedLitresPerHour: z.coerce.number().positive().max(1000).optional().nullable(),
  /** The hour meter today, so the first run continues from it. */
  hourMeter: meter.optional().nullable(),
  note: text(300),
});

export const GeneratorUpdate = GeneratorInput.omit({ hourMeter: true }).partial().extend({
  status: z.enum(["ACTIVE", "RETIRED"]).optional(),
});

export const GeneratorLogInput = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("RUN"),
    generatorId: z.string().min(1),
    startedAt: at.optional(),
    /** Leave out to start a run that is going now; give it to log a finished run. */
    endedAt: at.optional().nullable(),
    hourMeterStart: meter.optional().nullable(),
    hourMeterEnd: meter.optional().nullable(),
    reason: z.enum(RUN_REASONS).optional(),
    meterResetReason: text(300),
    note: text(500),
  }),
  z.object({
    kind: z.literal("REFUEL"),
    generatorId: z.string().min(1),
    at: at.optional(),
    litres: z.coerce.number().positive().max(100_000),
    unitPrice: z.coerce.number().positive().max(1_000_000).optional().nullable(),
    amount: z.coerce.number().min(0).max(1_000_000_000).optional().nullable(),
    hourMeter: meter.optional().nullable(),
    expenseId: z.string().min(1).optional().nullable(),
    meterResetReason: text(300),
    note: text(500),
  }),
  z.object({
    kind: z.literal("READING"),
    generatorId: z.string().min(1),
    at: at.optional(),
    hourMeter: meter,
    meterResetReason: text(300),
    note: text(500),
  }),
]);
export type GeneratorLogBody = z.infer<typeof GeneratorLogInput>;

export const StopRunInput = z.object({
  endedAt: at.optional(),
  hourMeterEnd: meter.optional().nullable(),
  note: text(500),
});

/**
 * STN-013: correct a logged entry in place (managers), instead of removing it
 * and logging it again. Only the fields of the entry's kind apply; a run that
 * is still going can't be given a stop time here (stop it instead). The
 * reason is kept in the audit row.
 */
export const EditGeneratorLogInput = z.object({
  startedAt: at.optional(),
  endedAt: at.optional(),
  hourMeterStart: meter.optional().nullable(),
  /** A run's closing meter, or the meter of a refuel or reading. */
  hourMeterEnd: meter.optional().nullable(),
  reason: z.enum(RUN_REASONS).optional(),
  litres: z.coerce.number().positive().max(100_000).optional(),
  unitPrice: z.coerce.number().positive().max(1_000_000).optional().nullable(),
  amount: z.coerce.number().min(0).max(1_000_000_000).optional().nullable(),
  meterResetReason: text(300),
  note: text(500),
  editReason: z.string().trim().min(3, "Say why the entry is being corrected.").max(300),
});

const n = (v: unknown) => (v === null || v === undefined ? null : Number(v));
const r2 = (v: number) => Math.round(v * 100) / 100;
const blank = (v: string | null | undefined) => v?.trim() || null;

async function stationFor(actor: TenantActor, stationId: string) {
  const station = await prisma.station.findFirst({ where: { id: stationId, tenantId: actor.tenantId }, select: { id: true, name: true, code: true, organizationId: true } });
  if (!station) throw new DomainError(404, "not_found", "Station not found.");
  assertOrgAccess(actor, station.organizationId);
  return station;
}

async function generatorAt(actor: TenantActor, stationId: string, generatorId: string) {
  const g = await prisma.generator.findFirst({ where: { id: generatorId, tenantId: actor.tenantId, stationId } });
  if (!g) throw new DomainError(404, "not_found", "Generator not found at this station.");
  return g;
}

function notFuture(d: Date, what: string) {
  if (d.getTime() > Date.now() + FUTURE_SLACK_MS) throw new DomainError(400, "validation_error", `${what} can't be in the future.`);
}

type Tx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

/** The meter readings either side of a moment, from the generator's other entries. */
async function meterBounds(db: Tx, generatorId: string, when: Date, excludeId?: string) {
  const others = { generatorId, ...(excludeId ? { id: { not: excludeId } } : {}) };
  const withMeter = { OR: [{ hourMeterEnd: { not: null } }, { hourMeterStart: { not: null } }] };
  const [before, after] = await Promise.all([
    db.generatorLog.findFirst({ where: { ...others, ...withMeter, startedAt: { lte: when } }, orderBy: { startedAt: "desc" }, select: { hourMeterStart: true, hourMeterEnd: true } }),
    db.generatorLog.findFirst({ where: { ...others, ...withMeter, startedAt: { gt: when } }, orderBy: { startedAt: "asc" }, select: { hourMeterStart: true, hourMeterEnd: true } }),
  ]);
  return {
    before: before ? (n(before.hourMeterEnd) ?? n(before.hourMeterStart)) : null,
    after: after ? (n(after.hourMeterStart) ?? n(after.hourMeterEnd)) : null,
  };
}

/** A reading must sit between the readings before and after it, unless the meter was reset (with a reason). */
async function checkMeter(db: Tx, g: { id: string; lastHourMeter: unknown }, when: Date, reading: number | null | undefined, resetReason: string | null, excludeId?: string) {
  if (reading === null || reading === undefined) return;
  const { before, after } = await meterBounds(db, g.id, when, excludeId);
  const floor = before ?? (n(g.lastHourMeter) !== null && after === null ? n(g.lastHourMeter) : null);
  if (floor !== null && reading < floor - 1e-9 && !resetReason) {
    throw new DomainError(409, "generator_meter_backwards", `The hour meter read ${floor} before this; ${reading} is lower. If the meter was replaced or reset, say so in "meter reset reason".`);
  }
  if (after !== null && reading > after + 1e-9) {
    throw new DomainError(409, "generator_meter_backwards", `A later entry has the hour meter at ${after}; ${reading} is higher. Check the reading or the time.`);
  }
}

/** Keep the generator's last meter reading equal to its latest entry's. */
async function refreshLastMeter(db: Tx, generatorId: string) {
  const latest = await db.generatorLog.findFirst({
    where: { generatorId, OR: [{ hourMeterEnd: { not: null } }, { hourMeterStart: { not: null } }] },
    orderBy: [{ startedAt: "desc" }, { createdAt: "desc" }],
    select: { hourMeterStart: true, hourMeterEnd: true },
  });
  // Bumps updatedAt too: concurrent writers on the same generator compare it (see claim()).
  await db.generator.update({ where: { id: generatorId }, data: { lastHourMeter: latest ? (n(latest.hourMeterEnd) ?? n(latest.hourMeterStart)) : null } });
}

/**
 * Compare-and-set on the generator row, so two devices starting a run on the
 * same generator at once can't both win.
 */
async function claim(db: Tx, g: { id: string; updatedAt: Date }) {
  const r = await db.generator.updateMany({ where: { id: g.id, updatedAt: g.updatedAt }, data: { updatedAt: new Date() } });
  if (!r.count) throw new DomainError(409, "conflict", "Someone else just updated this generator. Refresh and try again.");
}

async function assertNoOverlap(db: Tx, generatorId: string, from: Date, to: Date | null, excludeId?: string) {
  const clash = await db.generatorLog.findFirst({
    where: {
      generatorId,
      kind: "RUN",
      ...(excludeId ? { id: { not: excludeId } } : {}),
      ...(to ? { startedAt: { lt: to } } : {}),
      OR: [{ endedAt: null }, { endedAt: { gt: from } }],
    },
    select: { startedAt: true, endedAt: true },
  });
  if (!clash) return;
  if (!clash.endedAt) throw new DomainError(409, "generator_running", "This generator is already running. Stop that run first.");
  throw new DomainError(400, "validation_error", "This run overlaps another run on the same generator. Check the start and stop times.");
}

// ---------------------------------------------------------------------------
// Generators

export async function addGenerator(actor: TenantActor, stationId: string, input: z.infer<typeof GeneratorInput>) {
  await stationFor(actor, stationId);
  const name = input.name.trim();
  const dup = await prisma.generator.findFirst({ where: { tenantId: actor.tenantId, stationId, name }, select: { id: true } });
  if (dup) throw new DomainError(409, "conflict", `This station already has a generator called "${name}".`);
  return prisma.$transaction(async (tx) => {
    const g = await tx.generator.create({
      data: {
        tenantId: actor.tenantId,
        stationId,
        name,
        ratingKva: input.ratingKva ?? null,
        fuel: input.fuel ?? "DIESEL",
        expectedLitresPerHour: input.expectedLitresPerHour ?? null,
        lastHourMeter: input.hourMeter ?? null,
        note: blank(input.note),
        createdById: actor.userId,
      },
    });
    // The starting meter is kept as a reading, so later entries are checked against it.
    if (input.hourMeter !== null && input.hourMeter !== undefined) {
      await tx.generatorLog.create({ data: { tenantId: actor.tenantId, stationId, generatorId: g.id, kind: "READING", startedAt: new Date(), hourMeterEnd: input.hourMeter, note: "Meter when the generator was added", recordedById: actor.userId } });
    }
    return g;
  });
}

export async function updateGenerator(actor: TenantActor, stationId: string, generatorId: string, input: z.infer<typeof GeneratorUpdate>) {
  await stationFor(actor, stationId);
  const g = await generatorAt(actor, stationId, generatorId);
  if (input.name !== undefined && input.name.trim() !== g.name) {
    const dup = await prisma.generator.findFirst({ where: { tenantId: actor.tenantId, stationId, name: input.name.trim(), id: { not: g.id } }, select: { id: true } });
    if (dup) throw new DomainError(409, "conflict", `This station already has a generator called "${input.name.trim()}".`);
  }
  if (input.status === "RETIRED" && g.status !== "RETIRED") {
    const open = await prisma.generatorLog.findFirst({ where: { generatorId: g.id, kind: "RUN", endedAt: null }, select: { id: true } });
    if (open) throw new DomainError(409, "generator_running", "Stop the generator's open run before retiring it.");
  }
  return prisma.generator.update({
    where: { id: g.id },
    data: {
      ...(input.name !== undefined ? { name: input.name.trim() } : {}),
      ...(input.ratingKva !== undefined ? { ratingKva: input.ratingKva } : {}),
      ...(input.fuel !== undefined ? { fuel: input.fuel } : {}),
      ...(input.expectedLitresPerHour !== undefined ? { expectedLitresPerHour: input.expectedLitresPerHour } : {}),
      ...(input.note !== undefined ? { note: blank(input.note) } : {}),
      ...(input.status !== undefined ? { status: input.status, retiredAt: input.status === "RETIRED" ? (g.retiredAt ?? new Date()) : null } : {}),
    },
  });
}

// ---------------------------------------------------------------------------
// Log entries

export async function recordGeneratorLog(actor: TenantActor, stationId: string, body: GeneratorLogBody) {
  await stationFor(actor, stationId);
  const g = await generatorAt(actor, stationId, body.generatorId);
  if (g.status === "RETIRED") throw new DomainError(409, "generator_retired", "This generator is retired. Reactivate it to log against it.");
  const resetReason = blank(body.meterResetReason);
  const note = blank(body.note);

  if (body.kind === "RUN") {
    const startedAt = body.startedAt ?? new Date();
    notFuture(startedAt, "The start time");
    const endedAt = body.endedAt ?? null;
    if (endedAt) notFuture(endedAt, "The stop time");
    if (!endedAt && body.hourMeterEnd != null) throw new DomainError(400, "validation_error", "Give the stop time with the closing meter reading.");
    const hours = endedAt ? runHours({ startedAt, endedAt, hourMeterStart: body.hourMeterStart ?? null, hourMeterEnd: body.hourMeterEnd ?? null, maxHours: MAX_RUN_HOURS }) : null;
    return prisma.$transaction(async (tx) => {
      await claim(tx, g);
      await assertNoOverlap(tx, g.id, startedAt, endedAt);
      await checkMeter(tx, g, startedAt, body.hourMeterStart, resetReason);
      if (endedAt) await checkMeter(tx, g, endedAt, body.hourMeterEnd, null);
      const log = await tx.generatorLog.create({
        data: {
          tenantId: actor.tenantId,
          stationId,
          generatorId: g.id,
          kind: "RUN",
          startedAt,
          endedAt,
          hourMeterStart: body.hourMeterStart ?? null,
          hourMeterEnd: endedAt ? (body.hourMeterEnd ?? null) : null,
          hours: hours?.hours ?? null,
          hoursFromMeter: hours?.fromMeter ?? null,
          reason: body.reason ?? "GRID_OUTAGE",
          meterResetReason: resetReason,
          note,
          recordedById: actor.userId,
          endedById: endedAt ? actor.userId : null,
        },
      });
      await refreshLastMeter(tx, g.id);
      return log;
    });
  }

  const when = body.at ?? new Date();
  notFuture(when, "The time");

  if (body.kind === "READING") {
    return prisma.$transaction(async (tx) => {
      await claim(tx, g);
      await checkMeter(tx, g, when, body.hourMeter, resetReason);
      const log = await tx.generatorLog.create({
        data: { tenantId: actor.tenantId, stationId, generatorId: g.id, kind: "READING", startedAt: when, hourMeterEnd: body.hourMeter, meterResetReason: resetReason, note, recordedById: actor.userId },
      });
      await refreshLastMeter(tx, g.id);
      return log;
    });
  }

  // REFUEL
  let amount = body.amount ?? null;
  let unitPrice = body.unitPrice ?? null;
  let expenseId: string | null = null;
  if (body.expenseId) {
    const e = await prisma.expense.findFirst({
      where: { id: body.expenseId, tenantId: actor.tenantId, stationId, category: "FUEL_FOR_GEN", status: { in: ["PENDING", "APPROVED"] } },
      select: { id: true, amount: true, generatorRefuel: { select: { id: true } } },
    });
    if (!e) throw new DomainError(404, "not_found", "That generator-fuel expense wasn't found at this station (or it was rejected or voided).");
    if (e.generatorRefuel) throw new DomainError(409, "conflict", "That expense is already linked to another refuel.");
    expenseId = e.id;
    if (amount === null && unitPrice === null) amount = Number(e.amount);
  }
  if (amount === null && unitPrice !== null) amount = r2(unitPrice * body.litres);
  if (unitPrice === null && amount !== null && amount > 0) unitPrice = r2(amount / body.litres);
  return prisma.$transaction(async (tx) => {
    await claim(tx, g);
    await checkMeter(tx, g, when, body.hourMeter, resetReason);
    const log = await tx.generatorLog.create({
      data: {
        tenantId: actor.tenantId,
        stationId,
        generatorId: g.id,
        kind: "REFUEL",
        startedAt: when,
        hourMeterEnd: body.hourMeter ?? null,
        litres: body.litres,
        unitPrice,
        amount,
        expenseId,
        meterResetReason: resetReason,
        note,
        recordedById: actor.userId,
      },
    });
    if (body.hourMeter != null) await refreshLastMeter(tx, g.id);
    return log;
  });
}

/** Stop a run that is going (closing meter optional). */
export async function stopGeneratorRun(actor: TenantActor, stationId: string, logId: string, input: z.infer<typeof StopRunInput>) {
  await stationFor(actor, stationId);
  const log = await prisma.generatorLog.findFirst({ where: { id: logId, tenantId: actor.tenantId, stationId }, include: { generator: true } });
  if (!log) throw new DomainError(404, "not_found", "Log entry not found at this station.");
  if (log.kind !== "RUN" || log.endedAt) throw new DomainError(409, "generator_not_running", "This run has already been stopped.");
  const endedAt = input.endedAt ?? new Date();
  notFuture(endedAt, "The stop time");
  const hours = runHours({ startedAt: log.startedAt, endedAt, hourMeterStart: n(log.hourMeterStart), hourMeterEnd: input.hourMeterEnd ?? null, maxHours: MAX_RUN_HOURS });
  return prisma.$transaction(async (tx) => {
    await checkMeter(tx, log.generator, endedAt, input.hourMeterEnd, null, log.id);
    // Only an open run is stopped, so two devices stopping it at once can't both win.
    const r = await tx.generatorLog.updateMany({
      where: { id: log.id, endedAt: null },
      data: {
        endedAt,
        hourMeterEnd: input.hourMeterEnd ?? null,
        hours: hours.hours,
        hoursFromMeter: hours.fromMeter,
        endedById: actor.userId,
        ...(input.note ? { note: [log.note, blank(input.note)].filter(Boolean).join(" · ") } : {}),
      },
    });
    if (!r.count) throw new DomainError(409, "generator_not_running", "This run has already been stopped.");
    await refreshLastMeter(tx, log.generatorId);
    return tx.generatorLog.findUniqueOrThrow({ where: { id: log.id } });
  });
}

/** Correct a logged entry (managers). Returns the entry before and after, for the audit. */
export async function editGeneratorLog(actor: TenantActor, stationId: string, logId: string, input: z.infer<typeof EditGeneratorLogInput>) {
  await stationFor(actor, stationId);
  const log = await prisma.generatorLog.findFirst({ where: { id: logId, tenantId: actor.tenantId, stationId }, include: { generator: true } });
  if (!log) throw new DomainError(404, "not_found", "Log entry not found at this station.");
  const pick = <T>(v: T | undefined, current: T) => (v === undefined ? current : v);
  const resetReason = input.meterResetReason === undefined ? log.meterResetReason : blank(input.meterResetReason);
  const note = input.note === undefined ? log.note : blank(input.note);
  const startedAt = input.startedAt ?? log.startedAt;
  notFuture(startedAt, log.kind === "RUN" ? "The start time" : "The time");

  let data: Prisma.GeneratorLogUpdateManyMutationInput;
  if (log.kind === "RUN") {
    if (!log.endedAt && input.endedAt) throw new DomainError(409, "generator_running", "This run is still going. Stop it to give it a stop time.");
    if (input.litres !== undefined || input.amount !== undefined || input.unitPrice !== undefined) throw new DomainError(400, "validation_error", "A run has no litres or cost. Correct the refuel instead.");
    const endedAt = log.endedAt ? (input.endedAt ?? log.endedAt) : null;
    if (endedAt) notFuture(endedAt, "The stop time");
    const hourMeterStart = pick(input.hourMeterStart, n(log.hourMeterStart));
    const hourMeterEnd = endedAt ? pick(input.hourMeterEnd, n(log.hourMeterEnd)) : null;
    if (!endedAt && input.hourMeterEnd != null) throw new DomainError(400, "validation_error", "Stop the run to give its closing meter reading.");
    const hours = endedAt ? runHours({ startedAt, endedAt, hourMeterStart, hourMeterEnd, maxHours: MAX_RUN_HOURS }) : null;
    data = { startedAt, endedAt, hourMeterStart, hourMeterEnd, hours: hours?.hours ?? null, hoursFromMeter: hours?.fromMeter ?? null, reason: input.reason ?? log.reason, meterResetReason: resetReason, note };
    return saveEdit(log, data, async (tx) => {
      await assertNoOverlap(tx, log.generatorId, startedAt, endedAt, log.id);
      await checkMeter(tx, log.generator, startedAt, hourMeterStart, resetReason, log.id);
      if (endedAt) await checkMeter(tx, log.generator, endedAt, hourMeterEnd, null, log.id);
    });
  }
  if (input.endedAt !== undefined || input.hourMeterStart !== undefined || input.reason !== undefined) {
    throw new DomainError(400, "validation_error", "Only a run has a stop time, an opening meter reading and a reason.");
  }
  const hourMeterEnd = pick(input.hourMeterEnd, n(log.hourMeterEnd));
  if (log.kind === "READING") {
    if (hourMeterEnd === null) throw new DomainError(400, "validation_error", "A meter reading needs the hour meter.");
    if (input.litres !== undefined || input.amount !== undefined || input.unitPrice !== undefined) throw new DomainError(400, "validation_error", "A meter reading has no litres or cost.");
    data = { startedAt, hourMeterEnd, meterResetReason: resetReason, note };
  } else {
    // REFUEL: litres, price and amount stay consistent (amount = price × litres when only one is given).
    const litres = input.litres ?? Number(log.litres ?? 0);
    let unitPrice = pick(input.unitPrice, n(log.unitPrice));
    let amount = pick(input.amount, n(log.amount));
    if (input.unitPrice !== undefined && input.amount === undefined && unitPrice !== null) amount = r2(unitPrice * litres);
    else if (input.amount !== undefined && input.unitPrice === undefined && amount !== null && amount > 0) unitPrice = r2(amount / litres);
    else if (input.litres !== undefined && input.amount === undefined && unitPrice !== null) amount = r2(unitPrice * litres);
    data = { startedAt, hourMeterEnd, litres, unitPrice, amount, meterResetReason: resetReason, note };
  }
  return saveEdit(log, data, async (tx) => {
    await checkMeter(tx, log.generator, startedAt, hourMeterEnd, resetReason, log.id);
  });
}

async function saveEdit(log: GeneratorLog & { generator: { id: string; updatedAt: Date } }, data: Prisma.GeneratorLogUpdateManyMutationInput, checks: (tx: Tx) => Promise<void>) {
  const after = await prisma.$transaction(async (tx) => {
    await claim(tx, log.generator);
    await checks(tx);
    // Compare-and-set on the entry too, so two managers correcting it at once can't both win.
    const r = await tx.generatorLog.updateMany({ where: { id: log.id, updatedAt: log.updatedAt }, data });
    if (!r.count) throw new DomainError(409, "conflict", "Someone else just changed this entry. Refresh and try again.");
    await refreshLastMeter(tx, log.generatorId);
    return tx.generatorLog.findUniqueOrThrow({ where: { id: log.id } });
  });
  return { before: log, after };
}

/** What an entry said, for audit rows. */
export function generatorLogAudit(l: GeneratorLog) {
  return { generatorId: l.generatorId, kind: l.kind, startedAt: l.startedAt, endedAt: l.endedAt, hourMeterStart: n(l.hourMeterStart), hourMeterEnd: n(l.hourMeterEnd), hours: n(l.hours), reason: l.reason, litres: n(l.litres), unitPrice: n(l.unitPrice), amount: n(l.amount), note: l.note };
}

/** Remove a wrong entry (managers). The generator's last meter reading follows. */
export async function deleteGeneratorLog(actor: TenantActor, stationId: string, logId: string) {
  await stationFor(actor, stationId);
  const log = await prisma.generatorLog.findFirst({ where: { id: logId, tenantId: actor.tenantId, stationId } });
  if (!log) throw new DomainError(404, "not_found", "Log entry not found at this station.");
  await prisma.$transaction(async (tx) => {
    await tx.generatorLog.delete({ where: { id: log.id } });
    await refreshLastMeter(tx, log.generatorId);
  });
  return log;
}

// ---------------------------------------------------------------------------
// Reading

function logView(l: GeneratorLog, names: Map<string, string>, generators: Map<string, string>) {
  return {
    id: l.id,
    generatorId: l.generatorId,
    generator: generators.get(l.generatorId) ?? "Generator",
    kind: l.kind,
    startedAt: l.startedAt,
    endedAt: l.endedAt,
    hourMeterStart: n(l.hourMeterStart),
    hourMeterEnd: n(l.hourMeterEnd),
    hours: n(l.hours),
    hoursFromMeter: l.hoursFromMeter,
    reason: l.reason,
    litres: n(l.litres),
    unitPrice: n(l.unitPrice),
    amount: n(l.amount),
    expenseId: l.expenseId,
    meterResetReason: l.meterResetReason,
    note: l.note,
    recordedBy: names.get(l.recordedById) ?? "Former user",
  };
}

async function userNames(tenantId: string, ids: string[]) {
  const unique = [...new Set(ids)];
  const users = unique.length ? await prisma.tenantUser.findMany({ where: { tenantId, id: { in: unique } }, select: { id: true, firstName: true, lastName: true, email: true } }) : [];
  return new Map(users.map((u) => [u.id, [u.firstName, u.lastName].filter(Boolean).join(" ") || u.email]));
}

/** The month a business date falls in, as YYYY-MM. */
export const monthOf = (d: BusinessDate) => d.slice(0, 7);

/** The station screen: generators, what is running now, this month so far and the recent log. */
export async function generatorBoard(actor: TenantActor, stationId: string) {
  const station = await stationFor(actor, stationId);
  const policy = await getTenantPolicy(actor.tenantId);
  const today = businessDateOf(new Date(), policy.timezone);
  const month = monthOf(today);
  const [generators, logs, open] = await Promise.all([
    prisma.generator.findMany({ where: { tenantId: actor.tenantId, stationId }, orderBy: [{ status: "asc" }, { name: "asc" }] }),
    prisma.generatorLog.findMany({ where: { tenantId: actor.tenantId, stationId }, orderBy: { startedAt: "desc" }, take: 50 }),
    prisma.generatorLog.findMany({ where: { tenantId: actor.tenantId, stationId, kind: "RUN", endedAt: null } }),
  ]);
  const names = await userNames(actor.tenantId, logs.map((l) => l.recordedById));
  const gName = new Map(generators.map((g) => [g.id, g.name]));
  const report = await generatorMonthlyReport(actor, { month, stationId });
  const monthBy = new Map((report.stations[0]?.generators ?? []).map((g) => [g.generatorId, g]));
  const canSeeExpenses = hasPermission(actor, PERMISSIONS.TENANT_EXPENSES_READ.key);
  const expenses = canSeeExpenses
    ? await prisma.expense.findMany({
        where: { tenantId: actor.tenantId, stationId, category: "FUEL_FOR_GEN", status: { in: ["PENDING", "APPROVED"] }, generatorRefuel: { is: null }, createdAt: { gte: businessDayWindow(addDays(today, -60), policy.timezone).start } },
        orderBy: { createdAt: "desc" },
        take: 30,
        select: { id: true, amount: true, description: true, createdAt: true, status: true },
      })
    : [];
  return {
    station: { id: station.id, name: station.name },
    month,
    generators: generators.map((g) => {
      const run = open.find((o) => o.generatorId === g.id) ?? null;
      const m = monthBy.get(g.id);
      return {
        id: g.id,
        name: g.name,
        ratingKva: n(g.ratingKva),
        fuel: g.fuel,
        expectedLitresPerHour: n(g.expectedLitresPerHour),
        status: g.status,
        lastHourMeter: n(g.lastHourMeter),
        note: g.note,
        running: run ? { logId: run.id, startedAt: run.startedAt, hourMeterStart: n(run.hourMeterStart), reason: run.reason } : null,
        month: m ? { runs: m.runs, hours: m.hours, outageHours: m.outageHours, litres: m.litres, cost: m.cost, litresPerHour: m.litresPerHour } : { runs: 0, hours: 0, outageHours: 0, litres: 0, cost: 0, litresPerHour: null },
      };
    }),
    monthTotals: report.stations[0]?.totals ?? null,
    logs: logs.map((l) => logView(l, names, gName)),
    unlinkedExpenses: expenses.map((e) => ({ id: e.id, amount: Number(e.amount), description: e.description, createdAt: e.createdAt, status: e.status })),
  };
}

export const GeneratorReportQuery = z.object({
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Use a YYYY-MM month.").optional(),
  stationId: z.string().min(1).max(64).optional(),
  format: z.enum(["json", "csv"]).optional(),
});

/**
 * The monthly power report: per station and generator, runs, hours (and how
 * many in grid outages), fuel put in and its cost, litres per hour against
 * the expected burn, and the station's power cost per litre of fuel sold.
 * With expenses access it also sets the generator-fuel expenses booked in the
 * month beside the logged refuels, so fuel paid for but not logged shows up.
 */
export async function generatorMonthlyReport(actor: TenantActor, opts: { month?: string; stationId?: string | null; orgId?: string | null }) {
  const policy = await getTenantPolicy(actor.tenantId);
  const today = businessDateOf(new Date(), policy.timezone);
  const month = opts.month ?? monthOf(today);
  const { first, last } = monthDays(month);
  const from = businessDayWindow(first, policy.timezone).start;
  const to = businessDayWindow(last, policy.timezone).end;
  const orgId = actor.organizationId ?? opts.orgId ?? null;
  const stations = await prisma.station.findMany({
    where: { tenantId: actor.tenantId, ...(orgId ? { organizationId: orgId } : {}), ...(opts.stationId ? { id: opts.stationId } : {}) },
    orderBy: { name: "asc" },
    select: { id: true, name: true, code: true },
  });
  if (opts.stationId && !stations.length) throw new DomainError(404, "not_found", "Station not found.");
  const ids = stations.map((s) => s.id);
  const canSeeExpenses = hasPermission(actor, PERMISSIONS.TENANT_EXPENSES_READ.key);
  const [generators, logs, sales, expenses] = await Promise.all([
    prisma.generator.findMany({ where: { tenantId: actor.tenantId, stationId: { in: ids } }, orderBy: { name: "asc" } }),
    prisma.generatorLog.findMany({ where: { tenantId: actor.tenantId, stationId: { in: ids }, startedAt: { gte: from, lt: to } }, orderBy: { startedAt: "asc" } }),
    prisma.salesLog.groupBy({
      by: ["stationId"],
      where: { tenantId: actor.tenantId, stationId: { in: ids }, isDebtRepayment: false, status: { not: "REJECTED" }, logDate: { gte: toDbDate(first), lte: toDbDate(last) } },
      _sum: { litersSold: true },
    }),
    canSeeExpenses
      ? prisma.expense.findMany({
          where: { tenantId: actor.tenantId, stationId: { in: ids }, category: "FUEL_FOR_GEN", status: "APPROVED", createdAt: { gte: from, lt: to } },
          select: { id: true, stationId: true, amount: true, generatorRefuel: { select: { id: true } } },
        })
      : Promise.resolve([]),
  ]);
  const soldBy = new Map(sales.map((s) => [s.stationId, Number(s._sum.litersSold ?? 0)]));
  const rows = stations.map((s) => {
    const gens = generators.filter((g) => g.stationId === s.id);
    const stationLogs = logs.filter((l) => l.stationId === s.id);
    const figures: MonthFigures = generatorMonthFigures({
      generators: gens.map((g) => ({ id: g.id, name: g.name, status: g.status, expectedLitresPerHour: n(g.expectedLitresPerHour) })),
      logs: stationLogs.map((l) => ({ generatorId: l.generatorId, kind: l.kind, startedAt: l.startedAt, endedAt: l.endedAt, hours: n(l.hours), reason: l.reason, litres: n(l.litres), amount: n(l.amount) })),
      litresSold: soldBy.get(s.id) ?? 0,
      timeZone: policy.timezone,
    });
    const ex = expenses.filter((e) => e.stationId === s.id);
    const booked = ex.reduce((sum, e) => sum + Number(e.amount), 0);
    const linked = ex.filter((e) => e.generatorRefuel).reduce((sum, e) => sum + Number(e.amount), 0);
    return {
      stationId: s.id,
      station: s.name,
      code: s.code,
      ...figures,
      expenses: canSeeExpenses ? { booked: r2(booked), linked: r2(linked), gap: r2(booked - figures.totals.cost), count: ex.length } : null,
    };
  });
  const withActivity = rows.filter((r) => r.generators.length);
  const sum = (f: (r: (typeof rows)[number]) => number) => r2(withActivity.reduce((a, r) => a + f(r), 0));
  const litresSold = sum((r) => r.totals.litresSold);
  const cost = sum((r) => r.totals.cost);
  return {
    month,
    from: first,
    to: last,
    timezone: policy.timezone,
    generatedAt: new Date().toISOString(),
    stations: opts.stationId ? rows : withActivity,
    totals: {
      stations: withActivity.length,
      generators: withActivity.reduce((a, r) => a + r.generators.length, 0),
      runs: withActivity.reduce((a, r) => a + r.totals.runs, 0),
      hours: sum((r) => r.totals.hours),
      outageHours: sum((r) => r.totals.outageHours),
      litres: sum((r) => r.totals.litres),
      cost,
      litresSold,
      costPerLitreSold: litresSold > 0 ? Math.round((cost / litresSold) * 1000) / 1000 : null,
    },
    stationsWithoutGenerators: rows.filter((r) => !r.generators.length).map((r) => r.station),
  };
}

/** The report as CSV: one row per generator. */
export function generatorReportCsv(report: Awaited<ReturnType<typeof generatorMonthlyReport>>) {
  const head = ["Month", "Station", "Generator", "Status", "Runs", "Hours", "Grid outage hours", "Open runs", "Litres put in", "Fuel cost", "Litres per hour", "Expected litres per hour", "Cost per hour", "Station litres sold", "Station power cost per litre sold", "Flags"];
  const out = [head];
  for (const s of report.stations) {
    for (const g of s.generators) {
      out.push([report.month, s.station, g.name, g.status, g.runs, g.hours, g.outageHours, g.openRuns, g.litres, g.cost, g.litresPerHour, g.expectedLitresPerHour, g.costPerHour, s.totals.litresSold, s.totals.costPerLitreSold, g.flags.join("; ")].map((v) => (v === null || v === undefined ? "" : String(v))));
    }
  }
  return out.map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
}
