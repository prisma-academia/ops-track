import { createHash } from "node:crypto";
import { ZodError } from "zod";
import { SYNC_COMMAND_TYPES, SYNC_COMMANDS, SyncBatchInput, type SyncBatch, type SyncCommandType, type SyncOutcome, type SyncResult } from "@opstrack/contracts/sync";
import type { Prisma, SyncCommand, SyncCommandStatus } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { audit } from "@/lib/auth/audit";
import { AuthError } from "@/lib/auth/guards";
import type { TenantActor } from "@/lib/auth/permissions";
import { logger } from "@/lib/logger";
import { actOnDay, openDay } from "@/lib/station/day";
import { serialiseDay } from "@/lib/station/day-api";
import { closeShift, openShift } from "@/lib/station/shifts";
import { recordDip } from "@/lib/station/dips";
import { businessDateOf } from "@/lib/shared/time";
import { getTenantPolicy } from "@/lib/tenant/policy";
import { EXCEPTION_RULES } from "@/lib/exceptions/rules";
import { addTender } from "@/lib/station/tenders";
import { recordOfflineFill } from "@/lib/commercial/offline-allowance";
import { recordGeneratorLog, stopGeneratorRun } from "@/lib/station/generators";
import { receiveTransfer, sendTransfer } from "@/lib/inventory/transfers";

/**
 * ARCH-009 (`08` §8): offline devices queue commands and send them in order.
 * Each command carries the device's own id; a resend of the same id returns
 * the stored result instead of running again. Conflicts (the server moved on
 * since the device last synced) are reported with the server's current state
 * and are never overwritten.
 */

// ARCH-011: the command payloads, the batch and the result shape are part of
// the shared mobile contracts (packages/contracts/src/sync.ts).
export { SYNC_COMMANDS, SyncBatchInput, type SyncBatch, type SyncCommandType, type SyncOutcome, type SyncResult };
const TYPES = SYNC_COMMAND_TYPES;
type Command = SyncBatch["commands"][number];
type Stored = Omit<SyncResult, "clientCommandId" | "type" | "status" | "originalStatus">;

/** A device's write lost to a newer server state: report it with what the server has now. */
const CONFLICT_CODES = new Set(["stale_version", "day_frozen", "already_closed"]);
/** A command still marked as running after this long was interrupted (crash, deploy) and may run again. */
const STALE_MS = 2 * 60 * 1000;
/**
 * Device clock window (08 §8): occurredAt may be up to 10 minutes ahead of the
 * server or 7 days behind it (a device offline for a long weekend). Outside
 * it the command still runs on the server's clock, and an exception asks a
 * person to check the device.
 */
export const SKEW_AHEAD_MS = 10 * 60 * 1000;
export const SKEW_BEHIND_MS = 7 * 86_400_000;

export function clockSkew(occurredAt: Date | null, receivedAt: Date): "ahead" | "behind" | null {
  if (!occurredAt) return null;
  const d = occurredAt.getTime() - receivedAt.getTime();
  if (d > SKEW_AHEAD_MS) return "ahead";
  if (-d > SKEW_BEHIND_MS) return "behind";
  return null;
}

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
/** Key order must not matter: a resend may serialise the payload differently. */
function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(",")}]`;
  if (v && typeof v === "object") {
    return `{${Object.keys(v as object)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stable((v as Record<string, unknown>)[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(v ?? null);
}

const OUTCOME: Record<Exclude<SyncCommandStatus, "PROCESSING">, "applied" | "conflict" | "rejected"> = { APPLIED: "applied", CONFLICT: "conflict", REJECTED: "rejected" };
const json = (v: Stored) => JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue;

type Meta = { ip: string | null; userAgent: string | null };

/** Run a batch in order. One command's conflict or rejection doesn't stop the rest. */
export async function runSyncBatch(actor: TenantActor, batch: SyncBatch, meta: Meta): Promise<{ results: SyncResult[] }> {
  const results: SyncResult[] = [];
  for (const cmd of batch.commands) results.push(await runOne(actor, batch.deviceId ?? null, cmd, meta));
  return { results };
}

async function runOne(actor: TenantActor, deviceId: string | null, cmd: Command, meta: Meta): Promise<SyncResult> {
  const head = { clientCommandId: cmd.clientCommandId, type: cmd.type };
  const payloadHash = sha256(stable({ type: cmd.type, payload: cmd.payload }));
  const where = { tenantId_clientCommandId: { tenantId: actor.tenantId, clientCommandId: cmd.clientCommandId } };

  let row = await prisma.syncCommand.findUnique({ where });
  if (!row) {
    try {
      row = await prisma.syncCommand.create({
        data: {
          tenantId: actor.tenantId,
          clientCommandId: cmd.clientCommandId,
          deviceId,
          type: cmd.type,
          payloadHash,
          payload: cmd.payload as Prisma.InputJsonValue,
          actorId: actor.userId,
          occurredAt: cmd.occurredAt ? new Date(cmd.occurredAt) : null,
        },
      });
      return execute(actor, row, cmd, meta);
    } catch (err) {
      if ((err as { code?: string }).code !== "P2002") throw err;
      row = await prisma.syncCommand.findUniqueOrThrow({ where }); // another request claimed it first
    }
  }

  if (row.actorId !== actor.userId || row.payloadHash !== payloadHash) {
    const e = new DomainError(422, "command_id_reused", "This command id was already used for a different command. Give each command its own id.");
    return { ...head, status: "rejected", error: { code: e.code, message: e.message } };
  }
  if (row.status !== "PROCESSING") return { ...head, status: "duplicate", originalStatus: OUTCOME[row.status], ...((row.result ?? {}) as Stored) };
  if (Date.now() - row.receivedAt.getTime() < STALE_MS) {
    return { ...head, status: "in_progress", error: { code: "idempotency_in_progress", message: "This command is still being processed. Send it again shortly." } };
  }
  // Interrupted run: take it over (only one request can win the update).
  const taken = await prisma.syncCommand.updateMany({ where: { id: row.id, status: "PROCESSING", receivedAt: row.receivedAt }, data: { receivedAt: new Date() } });
  if (!taken.count) return { ...head, status: "in_progress", error: { code: "idempotency_in_progress", message: "This command is still being processed. Send it again shortly." } };
  return execute(actor, row, cmd, meta);
}

async function finish(row: SyncCommand, status: Exclude<SyncCommandStatus, "PROCESSING">, stored: Stored, db: Pick<typeof prisma, "syncCommand"> = prisma) {
  await db.syncCommand.update({ where: { id: row.id }, data: { status, result: json(stored), completedAt: new Date() } });
}

async function execute(actor: TenantActor, row: SyncCommand, cmd: Command, meta: Meta): Promise<SyncResult> {
  const head = { clientCommandId: cmd.clientCommandId, type: cmd.type };
  try {
    if (!TYPES.includes(cmd.type as SyncCommandType)) {
      throw new DomainError(400, "unknown_command", `"${cmd.type}" isn't a command this server understands. Update the app.`);
    }
    const type = cmd.type as SyncCommandType;
    const skew = clockSkew(row.occurredAt, row.receivedAt);
    const data = await apply(actor, row, type, cmd.payload, meta, skew === null);
    const stored: Stored = { data };
    if (skew) {
      const message = skew === "ahead" ? "The device clock is ahead of the server. The server's time was used." : "This was captured more than 7 days ago by the device clock. The server's time was used.";
      stored.warnings = [{ code: "clock_skew", message }];
      const exceptionId = await raiseSyncException(actor, row, cmd, "clock", {
        severity: "LOW",
        title: `Device clock out of range on a synced ${cmd.type}`,
        description: `The device said this ${cmd.type} happened at ${row.occurredAt?.toISOString()}, but the server received it at ${row.receivedAt.toISOString()}. ${message} Check the device's date and time, and that the record landed on the right day.`,
      });
      if (exceptionId) stored.exceptionId = exceptionId;
    }
    // tender.add and client_fill.offline store their result inside their own transaction (exactly once); add the warning after.
    if ((type !== "tender.add" && type !== "client_fill.offline") || skew) await finish(row, "APPLIED", stored);
    return { ...head, status: "applied", ...stored };
  } catch (err) {
    const known = asKnown(err);
    if (!known) {
      // Not stored, so the device's retry runs it again.
      logger.error({ err, clientCommandId: cmd.clientCommandId, type: cmd.type }, "sync command failed");
      await prisma.syncCommand.deleteMany({ where: { id: row.id, status: "PROCESSING" } });
      return { ...head, status: "failed", error: { code: "server_error", message: "Something went wrong on our side. The app will send this again." } };
    }
    if (CONFLICT_CODES.has(known.code)) {
      const current = await currentState(cmd);
      const stored: Stored = { error: known, current };
      // 08 §8: a conflict becomes an exception for a person, never a silent overwrite.
      const exceptionId = await raiseSyncException(actor, row, cmd, "conflict", {
        severity: "MEDIUM",
        title: `Offline ${cmd.type} not applied: ${known.code.replace(/_/g, " ")}`,
        description: `A device sent ${cmd.type} (command ${cmd.clientCommandId}) captured ${row.occurredAt?.toISOString() ?? "at an unknown time"}, but the server had moved on: ${known.message} Nothing was overwritten. Compare what the device recorded with the record now and redo the change by hand if it still applies.`,
        stationDayId: current && typeof current === "object" && (current as { entity?: string }).entity === "station_day" ? ((current as { id?: string }).id ?? null) : null,
      });
      if (exceptionId) stored.exceptionId = exceptionId;
      await finish(row, "CONFLICT", stored);
      return { ...head, status: "conflict", ...stored };
    }
    await finish(row, "REJECTED", { error: known });
    return { ...head, status: "rejected", error: known };
  }
}

function asKnown(err: unknown): { code: string; message: string } | null {
  if (err instanceof DomainError && err.status < 500) return { code: err.code, message: err.message };
  if (err instanceof AuthError && err.status < 500) return { code: err.status === 401 ? "unauthorized" : "forbidden", message: err.message };
  if (err instanceof ZodError) {
    const issue = err.issues[0];
    return { code: "validation_error", message: issue ? `${issue.path.join(".") || "payload"}: ${issue.message}` : "The command isn't valid." };
  }
  return null;
}

async function apply(actor: TenantActor, row: SyncCommand, type: SyncCommandType, raw: unknown, meta: Meta, trustClock: boolean): Promise<unknown> {
  const log = (action: string, targetType: string, targetId: string, after: object) =>
    audit({ actorType: "TENANT_USER", actorId: actor.userId, action, tenantId: actor.tenantId, targetType, targetId, after: { ...after, via: "sync", clientCommandId: row.clientCommandId }, ip: meta.ip, userAgent: meta.userAgent });

  switch (type) {
    case "day.open": {
      const p = SYNC_COMMANDS["day.open"].parse(raw);
      // 08 §8: with no date given, the business date is the one the device captured it on (station time zone).
      let businessDate = p.businessDate;
      if (!businessDate && trustClock && row.occurredAt) businessDate = businessDateOf(row.occurredAt, (await getTenantPolicy(actor.tenantId)).timezone);
      const day = await openDay(actor, p.stationId, businessDate);
      await log("station.day.open", "StationDay", day.id, { stationId: p.stationId, businessDate: day.businessDate.toISOString().slice(0, 10) });
      return { day: dayView(day, actor) };
    }
    case "day.transition": {
      const p = SYNC_COMMANDS["day.transition"].parse(raw);
      const day = await actOnDay(actor, p.dayId, p.action, { reason: p.reason, version: p.expectedVersion });
      await log(`station.day.${p.action}`, "StationDay", day.id, { status: day.status, reason: p.reason ?? null });
      return { day: dayView(day, actor) };
    }
    case "tender.add": {
      const { stationId, dayId, expectedVersion, ...tender } = SYNC_COMMANDS["tender.add"].parse(raw);
      const created = await prisma.$transaction(async (tx) => {
        if (expectedVersion !== undefined) {
          const day = await tx.stationDay.findFirst({ where: { id: dayId, tenantId: actor.tenantId, stationId }, select: { version: true } });
          if (day && day.version !== expectedVersion) throw new DomainError(409, "stale_version", "This day changed since the device last synced. Pull the latest day and check before adding tenders.");
        }
        const t = await addTender(actor, stationId, dayId, tender, tx);
        const data = { tender: { ...t, amount: Number(t.amount) } };
        await finish(row, "APPLIED", { data }, tx);
        return data;
      });
      await log("station.day.tender.add", "StationDayTender", created.tender.id, { dayId, method: tender.method, amount: tender.amount });
      return created;
    }
    case "shift.close": {
      const { stationId, shiftId, ...input } = SYNC_COMMANDS["shift.close"].parse(raw);
      const { shift, litersSold } = await closeShift(actor, stationId, shiftId, input);
      await log("shift.close", "ShiftLog", shiftId, { closingMeter: input.closingMeter, litersSold, declaredCash: input.declaredCash, declaredPos: input.declaredPos, declaredTransfer: input.declaredTransfer });
      return { shift: shiftView(shift) };
    }
    case "shift.open": {
      const { stationId, ...input } = SYNC_COMMANDS["shift.open"].parse(raw);
      const r = await openShift(actor, stationId, input);
      await log("shift.open", "ShiftLog", r.shiftLog.id, { attendantId: input.attendantId, nozzleId: input.nozzleId });
      return { shift: shiftView(r.shiftLog), previousClosingMeter: r.previousClosingMeter, unmeteredLitres: r.unmeteredLitres };
    }
    case "dip.record": {
      const { stationId, ...input } = SYNC_COMMANDS["dip.record"].parse(raw);
      const r = await recordDip(actor, stationId, input);
      await log("tank_dipping.record", "TankDipping", r.dipping.id, r.auditAfter);
      const d = r.dipping;
      return { dipping: { id: d.id, tankId: d.tankId, dippingType: d.dippingType, dippingLiters: Number(d.dippingLiters), reason: d.reason, recordedAt: d.recordedAt }, priceUpdated: r.priceUpdated };
    }
    case "client_fill.offline": {
      const input = SYNC_COMMANDS["client_fill.offline"].parse(raw);
      // The device's capture time when its clock is in range, else the server's.
      const capturedAt = trustClock && row.occurredAt ? row.occurredAt : row.receivedAt;
      const r = await recordOfflineFill(actor, input, { capturedAt, commandId: row.clientCommandId, inTx: (tx, data) => finish(row, "APPLIED", { data }, tx) });
      await log("client.fuel_order.offline_dispense", "ClientFuelOrder", r.order.id, { liters: input.liters, totalAmount: r.order.totalAmount, issues: r.issues.length, exceptionId: r.exceptionId });
      return r;
    }
    case "generator.log": {
      // STN-013: with no time given, the entry is dated when the device captured it (when its clock is in range).
      const { stationId, ...input } = SYNC_COMMANDS["generator.log"].parse(raw);
      const captured = trustClock && row.occurredAt ? row.occurredAt : undefined;
      const body = input.kind === "RUN" ? { ...input, startedAt: input.startedAt ?? captured } : { ...input, at: input.at ?? captured };
      const l = await recordGeneratorLog(actor, stationId, body);
      await log(`generator.${l.kind.toLowerCase()}_logged`, "GeneratorLog", l.id, { generatorId: l.generatorId, kind: l.kind, startedAt: l.startedAt, endedAt: l.endedAt, litres: l.litres === null ? null : Number(l.litres), amount: l.amount === null ? null : Number(l.amount) });
      return { log: { id: l.id, generatorId: l.generatorId, kind: l.kind, startedAt: l.startedAt, endedAt: l.endedAt, hours: l.hours === null ? null : Number(l.hours) } };
    }
    case "generator.stop": {
      const { stationId, logId, ...input } = SYNC_COMMANDS["generator.stop"].parse(raw);
      const captured = trustClock && row.occurredAt ? row.occurredAt : undefined;
      const l = await stopGeneratorRun(actor, stationId, logId, { ...input, endedAt: input.endedAt ?? captured });
      await log("generator.run_stopped", "GeneratorLog", l.id, { hours: Number(l.hours), fromMeter: l.hoursFromMeter });
      return { log: { id: l.id, hours: l.hours === null ? null : Number(l.hours), hoursFromMeter: l.hoursFromMeter } };
    }
    case "transfer.send": {
      const input = SYNC_COMMANDS["transfer.send"].parse(raw);
      const captured = trustClock && row.occurredAt ? row.occurredAt : null;
      const t = await sendTransfer(actor, { ...input, sentAt: input.sentAt ?? captured });
      await log("stock_transfer.sent", "StockTransfer", t.id, { fromTankId: t.fromTankId, toStationId: t.toStationId, litres: input.litres, reference: t.reference });
      return { transfer: { id: t.id, status: t.status } };
    }
    case "transfer.receive": {
      const { transferId, ...input } = SYNC_COMMANDS["transfer.receive"].parse(raw);
      const captured = trustClock && row.occurredAt ? row.occurredAt : null;
      const r = await receiveTransfer(actor, transferId, { ...input, receivedAt: input.receivedAt ?? captured });
      await log("stock_transfer.received", "StockTransfer", transferId, { litresReceived: input.litresReceived, ...r });
      return { transfer: r };
    }
  }
}

/**
 * Open an exception ticket for a synced command (once per command and kind).
 * Never fails the command: if the ticket can't be written, it is logged.
 */
async function raiseSyncException(
  actor: TenantActor,
  row: SyncCommand,
  cmd: Command,
  kind: "conflict" | "clock",
  t: { severity: "LOW" | "MEDIUM"; title: string; description: string; stationDayId?: string | null },
): Promise<string | null> {
  try {
    const stationId = await stationOf(cmd);
    if (!stationId) return null;
    const sourceKey = `sync-${kind}:${row.id}`;
    const existing = await prisma.ticket.findUnique({ where: { sourceKey }, select: { id: true } });
    if (existing) return existing.id;
    const ticket = await prisma.ticket.create({
      data: {
        tenantId: actor.tenantId,
        stationId,
        raisedById: actor.userId,
        category: "OTHER",
        severity: t.severity ?? EXCEPTION_RULES.OTHER.severity,
        origin: "MOBILE",
        title: t.title.slice(0, 200),
        description: t.description,
        status: "OPEN",
        stationDayId: t.stationDayId ?? null,
        sourceKey,
      },
      select: { id: true },
    });
    return ticket.id;
  } catch (err) {
    logger.warn({ err, clientCommandId: cmd.clientCommandId, kind }, "sync exception not raised");
    return null;
  }
}

/** The station a command is about (its payload, else the day, shift or tank it names), within the tenant. */
async function stationOf(cmd: Command): Promise<string | null> {
  const p = cmd.payload as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === "string" && v.length > 0 ? v : null);
  const stationId = str(p.stationId);
  if (stationId) {
    const s = await prisma.station.findFirst({ where: { id: stationId }, select: { id: true } });
    if (s) return s.id;
  }
  if (str(p.dayId)) return (await prisma.stationDay.findFirst({ where: { id: str(p.dayId)! }, select: { stationId: true } }))?.stationId ?? null;
  if (str(p.shiftId)) {
    return (await prisma.shiftLog.findFirst({ where: { id: str(p.shiftId)! }, select: { nozzle: { select: { pump: { select: { stationId: true } } } } } }))?.nozzle.pump.stationId ?? null;
  }
  return null;
}

function dayView(day: Parameters<typeof serialiseDay>[0], actor: TenantActor) {
  const { summary: _summary, ...rest } = serialiseDay(day, actor);
  void _summary;
  return rest;
}

function shiftView(s: { id: string; nozzleId: string; openingMeter: unknown; closingMeter: unknown; litersSold: unknown; shiftDate: Date; closedAt: Date | null }) {
  const n = (v: unknown) => (v === null || v === undefined ? null : Number(v));
  return { id: s.id, nozzleId: s.nozzleId, openingMeter: n(s.openingMeter), closingMeter: n(s.closingMeter), litersSold: n(s.litersSold), shiftDate: s.shiftDate.toISOString().slice(0, 10), closedAt: s.closedAt };
}

/** What the server has now, for a conflict. */
async function currentState(cmd: Command): Promise<unknown> {
  const p = cmd.payload as Record<string, unknown>;
  if (typeof p.dayId === "string") {
    const day = await prisma.stationDay.findFirst({ where: { id: p.dayId }, select: { id: true, status: true, version: true, businessDate: true, updatedAt: true } });
    return day ? { entity: "station_day", ...day, businessDate: day.businessDate.toISOString().slice(0, 10) } : null;
  }
  if (typeof p.shiftId === "string") {
    const shift = await prisma.shiftLog.findFirst({ where: { id: p.shiftId } });
    return shift ? { entity: "shift", ...shiftView(shift) } : null;
  }
  if (typeof p.tankId === "string") {
    const tank = await prisma.tank.findFirst({ where: { id: p.tankId }, select: { id: true, currentLiters: true } });
    return tank ? { entity: "tank", id: tank.id, currentLiters: Number(tank.currentLiters) } : null;
  }
  if (typeof p.stationId === "string" && typeof p.businessDate === "string") {
    const day = await prisma.stationDay.findFirst({ where: { stationId: p.stationId, businessDate: new Date(`${p.businessDate}T00:00:00Z`) }, select: { id: true, status: true, version: true } });
    return day ? { entity: "station_day", ...day } : null;
  }
  return null;
}
