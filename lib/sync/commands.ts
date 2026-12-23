import { createHash } from "node:crypto";
import { z, ZodError } from "zod";
import type { Prisma, SyncCommand, SyncCommandStatus } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { audit } from "@/lib/auth/audit";
import { AuthError } from "@/lib/auth/guards";
import type { TenantActor } from "@/lib/auth/permissions";
import { logger } from "@/lib/logger";
import { actOnDay, openDay } from "@/lib/station/day";
import { serialiseDay } from "@/lib/station/day-api";
import { CloseShiftInput, closeShift } from "@/lib/station/shifts";
import { addTender, TenderInput } from "@/lib/station/tenders";

/**
 * ARCH-009 (`08` §8): offline devices queue commands and send them in order.
 * Each command carries the device's own id; a resend of the same id returns
 * the stored result instead of running again. Conflicts (the server moved on
 * since the device last synced) are reported with the server's current state
 * and are never overwritten.
 */

const id = z.string().trim().min(1).max(64);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a YYYY-MM-DD date.");

/** The commands a station app can send today. Each maps onto an existing service. */
export const SYNC_COMMANDS = {
  "day.open": z.object({ stationId: id, businessDate: isoDate.optional() }),
  "day.transition": z.object({
    dayId: id,
    action: z.enum(["start_close", "cancel_close", "submit"]),
    /** The day's version the device last saw (required: a transition on a stale day is a conflict). */
    expectedVersion: z.number().int().positive(),
    reason: z.string().trim().max(500).optional().nullable(),
  }),
  "tender.add": TenderInput.extend({ stationId: id, dayId: id, expectedVersion: z.number().int().positive().optional() }),
  "shift.close": CloseShiftInput.extend({ stationId: id, shiftId: id }),
} as const;
export type SyncCommandType = keyof typeof SYNC_COMMANDS;
const TYPES = Object.keys(SYNC_COMMANDS) as SyncCommandType[];

export const SyncBatchInput = z.object({
  /** The app's install id, kept with each command for support. */
  deviceId: z.string().trim().min(1).max(120).optional(),
  commands: z
    .array(
      z.object({
        /** A ULID (or any unique id) the device made when the command was captured. */
        clientCommandId: z.string().trim().min(8).max(64).regex(/^[A-Za-z0-9_-]+$/, "Use letters, digits, - or _."),
        type: z.string().trim().min(1).max(40),
        occurredAt: z.iso.datetime({ offset: true }).optional(),
        payload: z.record(z.string(), z.unknown()).default({}),
      }),
    )
    .min(1)
    .max(50),
});
export type SyncBatch = z.infer<typeof SyncBatchInput>;
type Command = SyncBatch["commands"][number];

export type SyncOutcome = "applied" | "duplicate" | "conflict" | "rejected" | "in_progress" | "failed";
type Stored = { data?: unknown; error?: { code: string; message: string }; current?: unknown };
export type SyncResult = { clientCommandId: string; type: string; status: SyncOutcome; originalStatus?: "applied" | "conflict" | "rejected" } & Stored;

/** A device's write lost to a newer server state: report it with what the server has now. */
const CONFLICT_CODES = new Set(["stale_version", "day_frozen", "already_closed"]);
/** A command still marked as running after this long was interrupted (crash, deploy) and may run again. */
const STALE_MS = 2 * 60 * 1000;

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
    const data = await apply(actor, row, type, cmd.payload, meta);
    // tender.add stores its result inside its own transaction (exactly once).
    if (type !== "tender.add") await finish(row, "APPLIED", { data });
    return { ...head, status: "applied", data };
  } catch (err) {
    const known = asKnown(err);
    if (!known) {
      // Not stored, so the device's retry runs it again.
      logger.error({ err, clientCommandId: cmd.clientCommandId, type: cmd.type }, "sync command failed");
      await prisma.syncCommand.deleteMany({ where: { id: row.id, status: "PROCESSING" } });
      return { ...head, status: "failed", error: { code: "server_error", message: "Something went wrong on our side. The app will send this again." } };
    }
    if (CONFLICT_CODES.has(known.code)) {
      const stored: Stored = { error: known, current: await currentState(cmd) };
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

async function apply(actor: TenantActor, row: SyncCommand, type: SyncCommandType, raw: unknown, meta: Meta): Promise<unknown> {
  const log = (action: string, targetType: string, targetId: string, after: object) =>
    audit({ actorType: "TENANT_USER", actorId: actor.userId, action, tenantId: actor.tenantId, targetType, targetId, after: { ...after, via: "sync", clientCommandId: row.clientCommandId }, ip: meta.ip, userAgent: meta.userAgent });

  switch (type) {
    case "day.open": {
      const p = SYNC_COMMANDS["day.open"].parse(raw);
      const day = await openDay(actor, p.stationId, p.businessDate);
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
  }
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
  if (typeof p.stationId === "string" && typeof p.businessDate === "string") {
    const day = await prisma.stationDay.findFirst({ where: { stationId: p.stationId, businessDate: new Date(`${p.businessDate}T00:00:00Z`) }, select: { id: true, status: true, version: true } });
    return day ? { entity: "station_day", ...day } : null;
  }
  return null;
}
