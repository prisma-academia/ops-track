import type { StationDayStatus } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";

import { hasPermission, PERMISSIONS, type TenantActor } from "@/lib/auth/permissions";
import { todayIn, zonedDayStart } from "@/lib/reports/date-range";
import { defineMachine, recordTransition } from "@/lib/state/machine";
import { getTenantPolicy, modeFor } from "@/lib/tenant/policy";
import { businessDateOf } from "@/lib/shared/time";
import { assertPeriodOpen } from "@/lib/finance/periods";
import { enqueue } from "@/lib/outbox";
import { meterSummary, type MeterSummary } from "./meters";
import { tenderTotals, type TenderTotals } from "./tenders";
import { syncDayExceptions } from "./variance";
import { tankSheet, type TankSheetLine } from "./tank-readings";

/**
 * STN-001 (L3): the station day. One row per station per business date in the
 * tenant's time zone. It wraps the dips, sales and payments already recorded
 * for that date: submitting computes the day's totals and freezes the date,
 * approving needs a second person, and approved days lock after N days.
 */
export const stationDayMachine = defineMachine<StationDayStatus, DayAction>("StationDay", {
  start_close: { from: ["OPEN"], to: "CLOSING", label: "Start closing" },
  cancel_close: { from: ["CLOSING"], to: "OPEN", label: "Cancel closing" },
  submit: { from: ["CLOSING", "RETURNED", "REOPENED"], to: "SUBMITTED", label: "Submit the day" },
  start_review: { from: ["SUBMITTED"], to: "UNDER_REVIEW", label: "Start review" },
  approve: { from: ["SUBMITTED", "UNDER_REVIEW"], to: "APPROVED", label: "Approve the day" },
  return: { from: ["SUBMITTED", "UNDER_REVIEW"], to: "RETURNED", label: "Return for fixes" },
  reopen: { from: ["APPROVED"], to: "REOPENED", label: "Reopen the day" },
  lock: { from: ["APPROVED"], to: "LOCKED", label: "Lock the day" },
});
export type DayAction = "start_close" | "cancel_close" | "submit" | "start_review" | "approve" | "return" | "reopen" | "lock";
export const DAY_ACTIONS: DayAction[] = ["start_close", "cancel_close", "submit", "start_review", "approve", "return", "reopen", "lock"];

/** While a day is in one of these states its date accepts no new or changed dips and sales. */
export const FROZEN: ReadonlySet<StationDayStatus> = new Set(["SUBMITTED", "UNDER_REVIEW", "APPROVED", "LOCKED"]);

const OPERATE = PERMISSIONS.TENANT_STATION_DAY_OPERATE.key;
const APPROVE = PERMISSIONS.TENANT_STATION_DAY_APPROVE.key;
const WHO: Record<DayAction, "operate" | "approve" | "owner"> = {
  start_close: "operate",
  cancel_close: "operate",
  submit: "operate",
  start_review: "approve",
  approve: "approve",
  return: "approve",
  reopen: "owner",
  lock: "owner",
};

export function mayAct(actor: TenantActor, action: DayAction) {
  const who = WHO[action];
  if (who === "owner") return actor.isOwner;
  return hasPermission(actor, who === "operate" ? OPERATE : APPROVE);
}

const isoDay = (d: Date) => d.toISOString().slice(0, 10);
export const asDate = (day: string) => new Date(`${day}T00:00:00Z`);
function nextDay(day: string) {
  const d = asDate(day);
  d.setUTCDate(d.getUTCDate() + 1);
  return isoDay(d);
}

/** [start, end) of a business date in the time zone. */
export function dayWindow(day: string, timeZone: string) {
  return { start: zonedDayStart(day, timeZone), end: zonedDayStart(nextDay(day), timeZone) };
}

/** Business date (YYYY-MM-DD) that a moment falls on (DM-001: computed only in lib/shared/time). */
export { businessDateOf };

const n = (v: unknown) => Number(v ?? 0);
const r2 = (v: number) => Math.round(v * 100) / 100;

export type TankLine = {
  tankId: string;
  name: string;
  product: string;
  litresSold: number;
  closingLitres: number | null;
  endOfDayClosed: boolean;
  needsClosing: boolean;
  /** STN-003: litres through this tank's pumps by meter, and dip minus meter. */
  meterLitres: number;
  dipMinusMeter: number;
};
export type DaySummary = {
  tanks: TankLine[];
  sales: { count: number; litres: number; amount: number; byProduct: Record<string, { litres: number; amount: number }> };
  payments: { pos: number; transfer: number; credit: number; pending: number; rejected: number };
  pendingSales: number;
  expectedCash: number;
  meters: MeterSummary;
  /** STN-004: tenders entered for the day; shortOver = tenders − sales value (negative = short). */
  tenders: TenderTotals & { shortOver: number };
  /**
   * STN-002/STN-005: the day's tank sheet (opening + receipts ± transfers − meter
   * sales = book; closing − book = variance) as it stood when the day was
   * submitted or approved. Absent on days frozen before it was added.
   */
  tankSheet?: FrozenTankSheetLine[];
  computedAt: string;
};

export type FrozenTankSheetLine = Omit<TankSheetLine, "readings"> & { readingCount: number };

/** Freeze the tank sheet into the day summary (readings are kept as a count; the rows stay in tank_readings). */
export async function frozenTankSheet(tenantId: string, stationId: string, day: string): Promise<FrozenTankSheetLine[]> {
  const sheet = await tankSheet(tenantId, stationId, day);
  return sheet.tanks.map(({ readings, ...line }) => ({ ...line, readingCount: readings.length }));
}

/** Totals for a station's business date from the dips, sales and payments recorded on it. */
export async function computeDaySummary(tenantId: string, stationId: string, day: string, timeZone: string): Promise<DaySummary> {
  const { start, end } = dayWindow(day, timeZone);
  const [tanks, closings, openSessions, sales, meters] = await Promise.all([
    prisma.tank.findMany({ where: { tenantId, stationId, status: "ACTIVE" }, select: { id: true, name: true, productType: true }, orderBy: { name: "asc" } }),
    prisma.dippingClosing.findMany({
      where: { tenantId, recordedAt: { gte: start, lt: end }, session: { stationId } },
      orderBy: { recordedAt: "asc" },
      select: { closingLiters: true, reason: true, session: { select: { tankId: true } }, generatedSale: { select: { litersSold: true } } },
    }),
    prisma.dippingSession.findMany({ where: { tenantId, stationId, status: "OPEN", openedAt: { lt: end } }, select: { tankId: true } }),
    prisma.salesLog.findMany({
      where: { tenantId, stationId, logDate: asDate(day), isDebtRepayment: false },
      select: { productType: true, litersSold: true, pricePerLiter: true, amountPos: true, amountTransfer: true, appliedCredit: true, status: true, payments: { select: { status: true } } },
    }),
    meterSummary(tenantId, stationId, asDate(day)),
  ]);
  const dayRow = await prisma.stationDay.findUnique({ where: { stationId_businessDate: { stationId, businessDate: asDate(day) } }, select: { id: true } });
  const tenders = dayRow ? await tenderTotals(dayRow.id) : { count: 0, total: 0, byMethod: {} };

  const openTank = new Set(openSessions.map((s) => s.tankId));
  const lines: TankLine[] = tanks.map((t) => {
    const mine = closings.filter((c) => c.session.tankId === t.id);
    const endOfDayClosed = mine.some((c) => c.reason === "END_OF_DAY");
    const used = mine.length > 0 || openTank.has(t.id);
    const litresSold = r2(mine.reduce((sum, c) => sum + n(c.generatedSale?.litersSold), 0));
    const meterLitres = meters.byTank[t.id] ?? 0;
    return {
      tankId: t.id,
      name: t.name,
      product: t.productType,
      litresSold,
      meterLitres,
      dipMinusMeter: r2(litresSold - meterLitres),
      closingLitres: mine.length ? n(mine[mine.length - 1].closingLiters) : null,
      endOfDayClosed,
      needsClosing: used && !endOfDayClosed,
    };
  });

  const byProduct: DaySummary["sales"]["byProduct"] = {};
  let litres = 0;
  let amount = 0;
  let pos = 0;
  let transfer = 0;
  let credit = 0;
  let pendingPayments = 0;
  let rejected = 0;
  let pendingSales = 0;
  for (const s of sales) {
    const l = n(s.litersSold);
    const a = l * n(s.pricePerLiter);
    litres += l;
    amount += a;
    pos += n(s.amountPos);
    transfer += n(s.amountTransfer);
    credit += n(s.appliedCredit);
    if (s.status === "PENDING") pendingSales++;
    for (const p of s.payments) {
      if (p.status === "PENDING") pendingPayments++;
      if (p.status === "REJECTED") rejected++;
    }
    const b = (byProduct[s.productType] ??= { litres: 0, amount: 0 });
    b.litres = r2(b.litres + l);
    b.amount = r2(b.amount + a);
  }
  return {
    tanks: lines,
    sales: { count: sales.length, litres: r2(litres), amount: r2(amount), byProduct },
    payments: { pos: r2(pos), transfer: r2(transfer), credit: r2(credit), pending: pendingPayments, rejected },
    pendingSales,
    expectedCash: r2(amount - pos - transfer - credit),
    meters,
    tenders: { ...tenders, shortOver: r2(tenders.total - amount) },
    computedAt: new Date().toISOString(),
  };
}

/** Refuse edits to dips and sales on a date whose day is submitted, under review, approved or locked. */
export async function assertDayEditable(tenantId: string, stationId: string, at: Date | string, opts: { reviewing?: boolean } = {}) {
  const policy = await getTenantPolicy(tenantId);
  const day = typeof at === "string" ? at : businessDateOf(at, policy.timezone);
  await assertPeriodOpen(tenantId, day);
  const row = await prisma.stationDay.findUnique({ where: { stationId_businessDate: { stationId, businessDate: asDate(day) } }, select: { status: true, tenantId: true } });
  const frozen = opts.reviewing ? row?.status === "APPROVED" || row?.status === "LOCKED" : row && FROZEN.has(row.status);
  if (row && row.tenantId === tenantId && frozen) {
    throw new DomainError(409, "day_frozen", `The station day for ${day} is ${row.status.toLowerCase().replace(/_/g, " ")}. Ask a reviewer to return it, or an owner to reopen it, before changing its records.`);
  }
}

/** Open a station day (idempotent: an existing day for the date is returned). */
export async function openDay(actor: TenantActor, stationId: string, day?: string) {
  if (!hasPermission(actor, OPERATE)) throw new DomainError(403, "forbidden", "You don't have permission to do that.");
  const policy = await getTenantPolicy(actor.tenantId);
  const today = todayIn(policy.timezone);
  const date = day ?? today;
  if (date > today) throw new DomainError(400, "validation_error", "A day can't be opened in advance.");
  const station = await prisma.station.findFirst({ where: { id: stationId, tenantId: actor.tenantId }, select: { id: true } });
  if (!station) throw new DomainError(404, "not_found", "Station not found.");
  const existing = await prisma.stationDay.findUnique({ where: { stationId_businessDate: { stationId, businessDate: asDate(date) } } });
  if (existing) return existing;
  const previous = await prisma.stationDay.findFirst({
    where: { tenantId: actor.tenantId, stationId, businessDate: { lt: asDate(date) } },
    orderBy: { businessDate: "desc" },
    select: { businessDate: true, status: true },
  });
  if (previous && (previous.status === "OPEN" || previous.status === "CLOSING")) {
    throw new DomainError(409, "day_not_ready", `Submit ${isoDay(previous.businessDate)} before opening a new day.`);
  }
  try {
    return await prisma.$transaction(async (tx) => {
      const created = await tx.stationDay.create({ data: { tenantId: actor.tenantId, stationId, businessDate: asDate(date), openedById: actor.userId } });
      await recordTransition(tx, { tenantId: actor.tenantId, aggregateType: "StationDay", aggregateId: created.id, action: "open", fromState: null, toState: "OPEN", actorId: actor.userId });
      await enqueue(tx, { type: "StationDayOpened", tenantId: actor.tenantId, aggregateType: "StationDay", aggregateId: created.id, payload: { stationId, businessDate: date }, dedupeKey: `station-day:${created.id}:open` });
      return created;
    });
  } catch (err) {
    if ((err as { code?: string }).code === "P2002") {
      return prisma.stationDay.findUniqueOrThrow({ where: { stationId_businessDate: { stationId, businessDate: asDate(date) } } });
    }
    throw err;
  }
}

const EVENT: Partial<Record<DayAction, string>> = {
  submit: "StationDaySubmitted",
  approve: "StationDayApproved",
  return: "StationDayReturned",
  reopen: "StationDayReopened",
  lock: "StationDayLocked",
};

/** Apply an action to a day. `version`, when given, must match (stale screens get 409 stale_version). */
export async function actOnDay(
  actor: TenantActor | { system: true; tenantId: string },
  dayId: string,
  action: DayAction,
  opts: { reason?: string | null; version?: number } = {},
) {
  const system = "system" in actor;
  if (!system && !mayAct(actor, action)) throw new DomainError(403, "forbidden", "You don't have permission to do that.");
  const day = await prisma.stationDay.findFirst({ where: { id: dayId, tenantId: actor.tenantId } });
  if (!day) throw new DomainError(404, "not_found", "Station day not found.");
  if (opts.version !== undefined && opts.version !== day.version) {
    throw new DomainError(409, "stale_version", "This day changed since you opened it. Refresh and try again.");
  }
  const to = stationDayMachine.next(day.status, action);
  const userId = system ? null : actor.userId;
  const policy = await getTenantPolicy(actor.tenantId);
  const date = isoDay(day.businessDate);

  if ((action === "return" || action === "reopen") && !opts.reason?.trim()) {
    throw new DomainError(400, "validation_error", "Give a reason so the station knows what to fix.");
  }

  let summary: DaySummary | undefined;
  if (action === "submit" || action === "approve") {
    summary = await computeDaySummary(actor.tenantId, day.stationId, date, policy.timezone);
    summary.tankSheet = await frozenTankSheet(actor.tenantId, day.stationId, date);
  }
  if (action === "submit") {
    const missing = summary!.tanks.filter((t) => t.needsClosing).map((t) => t.name);
    if (missing.length) throw new DomainError(409, "day_not_ready", `Record the end-of-day dip for ${missing.join(", ")} first.`);
    // STN-004: tenders must be entered, and a short or over beyond tolerance needs an explanation.
    if (summary!.sales.count > 0 && summary!.tenders.count === 0) {
      throw new DomainError(409, "day_not_ready", "Enter how the day's sales were paid (cash, POS, transfer…) first.");
    }
    const gap = summary!.tenders.shortOver;
    if (summary!.sales.count > 0 && Math.abs(gap) > policy.tolerances.cashShort && !opts.reason?.trim()) {
      const word = gap < 0 ? "short" : "over";
      throw new DomainError(409, "explanation_required", `Tenders are ${word} by ₦${Math.abs(gap).toLocaleString("en-NG")}, beyond the ₦${policy.tolerances.cashShort.toLocaleString("en-NG")} tolerance. Explain why before submitting.`);
    }
    // STN-003: in meter or hybrid mode every nozzle shift of the day must be closed with a reading.
    if (modeFor(policy, day.stationId) !== "DIP" && summary!.meters.openShifts.length) {
      const list = summary!.meters.openShifts.map((o) => `${o.pump} ${o.nozzle}`).join(", ");
      throw new DomainError(409, "day_not_ready", `Close the meter readings for ${list} first.`);
    }
  }
  if (action === "approve") {
    if (!system && day.submittedById === actor.userId && !(actor.isOwner && policy.stationDay.ownerMaySelfApprove)) {
      throw new DomainError(403, "self_approval", "Someone other than the person who submitted the day must approve it.");
    }
    const open = summary!.pendingSales + summary!.payments.pending;
    if (open) throw new DomainError(409, "day_not_ready", `Verify or reject the ${open} sale${open === 1 ? "" : "s"} and payment${open === 1 ? "" : "s"} still pending first.`);
  }
  if (action === "lock" && !system) {
    // Owners may lock early; the nightly job locks after the policy window.
  }

  const now = new Date();
  return prisma.$transaction(async (tx) => {
    const updated = await tx.stationDay.updateMany({
      where: { id: day.id, version: day.version, status: day.status },
      data: {
        status: to,
        version: { increment: 1 },
        ...(summary ? { summary } : {}),
        ...(action === "submit" ? { submittedById: userId, submittedAt: now, shortExplanation: opts.reason?.trim() || null } : {}),
        ...(action === "start_review" ? { reviewerId: userId } : {}),
        ...(action === "approve" ? { approvedById: userId, approvedAt: now, reviewerId: day.reviewerId ?? userId } : {}),
        ...(action === "reopen" ? { approvedById: null, approvedAt: null } : {}),
        ...(action === "lock" ? { lockedAt: now } : {}),
        ...(opts.reason ? { note: opts.reason.trim().slice(0, 500) } : {}),
      },
    });
    if (!updated.count) throw new DomainError(409, "stale_version", "This day changed since you opened it. Refresh and try again.");
    if (action === "submit") {
      // STN-005: differences beyond tolerance become exceptions, in the same transaction.
      await syncDayExceptions(tx, {
        tenantId: actor.tenantId,
        stationId: day.stationId,
        dayId: day.id,
        date,
        raisedById: userId ?? day.openedById ?? day.submittedById ?? "",
        summary: summary!,
        policy,
        explanation: opts.reason?.trim() || null,
      });
    }
    await recordTransition(tx, { tenantId: actor.tenantId, aggregateType: "StationDay", aggregateId: day.id, action, fromState: day.status, toState: to, actorId: userId, reason: opts.reason });
    const event = EVENT[action];
    if (event) {
      // DM-002 will subscribe to StationDayApproved/Reopened to post and reverse journals.
      await enqueue(tx, { type: event, tenantId: actor.tenantId, aggregateType: "StationDay", aggregateId: day.id, payload: { stationId: day.stationId, businessDate: date, version: day.version + 1 }, dedupeKey: `station-day:${day.id}:${day.version + 1}` });
    }
    return tx.stationDay.findUniqueOrThrow({ where: { id: day.id } });
  });
}

/** Nightly: lock approved days older than each tenant's policy window. Platform context. */
export async function autoLockDays(now: Date = new Date()) {
  const candidates = await prisma.stationDay.findMany({ where: { status: "APPROVED" }, select: { id: true, tenantId: true, businessDate: true } });
  let locked = 0;
  const policies = new Map<string, Awaited<ReturnType<typeof getTenantPolicy>>>();
  for (const d of candidates) {
    if (!policies.has(d.tenantId)) policies.set(d.tenantId, await getTenantPolicy(d.tenantId, now));
    const p = policies.get(d.tenantId)!;
    if (p.stationDay.lockAfterDays <= 0) continue;
    const age = (asDate(todayIn(p.timezone, now)).getTime() - d.businessDate.getTime()) / 86_400_000;
    if (age < p.stationDay.lockAfterDays) continue;
    try {
      await actOnDay({ system: true, tenantId: d.tenantId }, d.id, "lock");
      locked++;
    } catch {
      // Changed meanwhile (reopened, already locked): skip.
    }
  }
  return { locked };
}
