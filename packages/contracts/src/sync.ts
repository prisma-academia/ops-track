import { z } from "zod";
import { zId, zIsoDate } from "./common";
import { RecordDipInput } from "./dips";
import { CloseShiftInput, OpenShiftInput } from "./shifts";
import { TenderInput } from "./tenders";
import { GeneratorLogInput, StopRunInput } from "./generators";
import { ReceiveTransferBody, SendTransferBody } from "./transfers";

/**
 * ARCH-009 / ARCH-011 (`todov1/08` §8): the offline sync protocol.
 *
 *   POST /api/v1/tenant/sync/commands  queued commands, in order (SyncBatchInput)
 *   GET  /api/v1/tenant/sync/changes   snapshot, or what changed since a cursor (ChangesQuery)
 *
 * Each command carries the device's own id; a resend of the same id returns
 * the stored result instead of running again. Conflicts are reported with the
 * server's current state and never overwritten.
 */

/** COM-005: a prepaid client fill pumped offline under a cached, signed allowance (`todov1/07` W5). */
export const OfflineFillInput = z.object({
  stationId: zId,
  /** The allowance token the device cached for this vehicle. */
  allowance: z.string().trim().min(20).max(2000),
  driverId: zId,
  liters: z.number().positive().max(5000),
  odometerReading: z.number().nonnegative().optional().nullable(),
  /** The 6-digit code from the driver's QR at the time, or their PIN. */
  driverCode: z.string().regex(/^\d{6}$/).optional(),
  driverPin: z.string().regex(/^\d{4,5}$/).optional(),
  notes: z.string().max(2000).optional().nullable(),
});
export type OfflineFill = z.infer<typeof OfflineFillInput>;

/** Day transitions a device may send (review and approval happen online). */
export const DEVICE_DAY_ACTIONS = ["start_close", "cancel_close", "submit"] as const;

/** The commands a station app can send, with the payload each takes. */
export const SYNC_COMMANDS = {
  "day.open": z.object({ stationId: zId, businessDate: zIsoDate.optional() }),
  "day.transition": z.object({
    dayId: zId,
    action: z.enum(DEVICE_DAY_ACTIONS),
    /** The day's version the device last saw (required: a transition on a stale day is a conflict). */
    expectedVersion: z.number().int().positive(),
    reason: z.string().trim().max(500).optional().nullable(),
  }),
  "tender.add": TenderInput.extend({ stationId: zId, dayId: zId, expectedVersion: z.number().int().positive().optional() }),
  "shift.close": CloseShiftInput.extend({ stationId: zId, shiftId: zId }),
  /** Opening meter reading for a nozzle (`RecordMeter` in 08 §8). */
  "shift.open": OpenShiftInput.extend({ stationId: zId }),
  /** A tank dip (`RecordDip` in 08 §8). */
  "dip.record": z.intersection(RecordDipInput, z.object({ stationId: zId })),
  /** COM-005: a prepaid client fill pumped offline. */
  "client_fill.offline": OfflineFillInput,
  /** STN-013: a generator run (started or finished), refuel or hour-meter reading. Times default to when the device captured it. */
  "generator.log": z.intersection(GeneratorLogInput, z.object({ stationId: zId })),
  /** STN-013: stop a generator run that is going. */
  "generator.stop": StopRunInput.extend({ stationId: zId, logId: zId }),
  /** INV-003: send product to another station. With no time given, it was sent when the device captured it. */
  "transfer.send": SendTransferBody,
  /** INV-003: receive a transfer at this station. With no time given, it arrived when the device captured it. */
  "transfer.receive": ReceiveTransferBody.extend({ transferId: zId }),
} as const;
export type SyncCommandType = keyof typeof SYNC_COMMANDS;
export type SyncCommandPayload<T extends SyncCommandType> = z.input<(typeof SYNC_COMMANDS)[T]>;
export const SYNC_COMMAND_TYPES = Object.keys(SYNC_COMMANDS) as SyncCommandType[];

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

/** How each command came back. */
export const SYNC_OUTCOMES = ["applied", "duplicate", "conflict", "rejected", "in_progress", "failed"] as const;
export type SyncOutcome = (typeof SYNC_OUTCOMES)[number];

export const SyncWarning = z.object({ code: z.string(), message: z.string() });
export type SyncWarning = z.infer<typeof SyncWarning>;

export const SyncResult = z.object({
  clientCommandId: z.string(),
  type: z.string(),
  status: z.enum(SYNC_OUTCOMES),
  /** On a duplicate: what the first run came to. */
  originalStatus: z.enum(["applied", "conflict", "rejected"]).optional(),
  data: z.unknown().optional(),
  error: z.object({ code: z.string(), message: z.string() }).optional(),
  /** On a conflict: the server's current state of the record. */
  current: z.unknown().optional(),
  exceptionId: z.string().optional(),
  warnings: z.array(SyncWarning).optional(),
});
export type SyncResult = z.infer<typeof SyncResult>;

/** What the server keeps a device up to date on. */
export const SYNC_ENTITIES = ["tank", "pump", "nozzle", "price", "station_day", "shift"] as const;
export type SyncEntity = (typeof SYNC_ENTITIES)[number];

export const ChangesQuery = z.object({
  stationId: zId,
  /** The cursor from the last pull. Leave out for a full snapshot. */
  since: z.string().trim().max(20).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(200),
});
export type ChangesQueryInput = z.input<typeof ChangesQuery>;

export const SyncChange = z.object({
  entity: z.enum(SYNC_ENTITIES),
  id: z.string(),
  op: z.enum(["upsert", "delete"]),
  data: z.unknown().optional(),
});
export type SyncChangeOut = z.infer<typeof SyncChange>;

export const ChangesPage = z.object({
  mode: z.enum(["snapshot", "changes"]),
  changes: z.array(SyncChange),
  /** Send it back as `since` on the next pull. */
  cursor: z.string(),
  hasMore: z.boolean(),
});
export type ChangesPage = z.infer<typeof ChangesPage>;
