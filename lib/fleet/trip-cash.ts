import { z } from "zod";
import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { Prisma } from "@/lib/generated/prisma/client";
import type { TenantActor } from "@/lib/auth/permissions";
import { zWorkspaceUpload as zUploadedFile } from "@/lib/storage/file-ref-server";
import { postTripCashQuietly } from "@/lib/fleet/fleet-ledger";
import { assertApproval } from "@/lib/auth/approvals";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { getTenantPolicy } from "@/lib/tenant/policy";
import { notifyInApp } from "@/lib/notifications/in-app";
import { logger } from "@/lib/logger";

/**
 * FLT-010 (US-9.4, `13` D2): driver cash on a trip.
 *
 *   advance  → cash handed to the driver (diesel, tolls, feeding, union levies…)
 *   expense  → what the driver spent, one line per receipt
 *   settle   → once the trip is off the road: balance = advanced − spent.
 *              Positive: the driver hands it back; negative: the company owes
 *              the driver. Lines without a receipt must be accepted
 *              explicitly. A settled trip's lines are frozen until it is reopened.
 *
 * Lines are voided with a reason, never deleted. Money is held to the kobo.
 *
 * Follow-up: every line, void, settlement and reopen is posted to the ledger
 * after it commits (lib/fleet/fleet-ledger.ts), best effort. Drivers can
 * record expenses from the trip link (`source` DRIVER_LINK, lib/fleet/driver-trip.ts).
 *
 * Q12 (owner decision): a settlement whose balance (either way, write-offs
 * included) is above the tenant policy's `approvals.driverCashAmount`
 * (default ₦100,000; 0 = never) waits as PENDING_APPROVAL. The lines stay
 * frozen and nothing posts until someone else approves it through the
 * existing approval rules (`trip_cash.approve`: payments rights, maker ≠
 * checker, approval limits). Reopening a pending settlement withdraws or
 * rejects it.
 */

export const CASH_CATEGORIES = ["DIESEL", "TOLLS", "FEEDING", "UNION_LEVY", "POLICE", "REPAIRS", "PARKING", "OTHER"] as const;
export const CASH_METHODS = ["CASH", "TRANSFER", "SALARY_DEDUCTION", "WRITE_OFF"] as const;

export const AddCashLine = z.object({
  kind: z.enum(["ADVANCE", "EXPENSE"]),
  category: z.enum(CASH_CATEGORIES),
  amount: z.coerce.number().positive().max(100_000_000),
  occurredAt: z.string().datetime({ offset: true }).optional(),
  receiptRef: zUploadedFile().nullish(),
  note: z.string().trim().max(1000).nullish(),
});
export type AddCashLineInput = z.infer<typeof AddCashLine>;

export const SettleCash = z.object({
  method: z.enum(CASH_METHODS),
  note: z.string().trim().max(1000).nullish(),
  /** Settle even though some expense lines have no receipt. */
  acceptMissingReceipts: z.boolean().optional(),
});
export type SettleCashInput = z.infer<typeof SettleCash>;

const kobo = (n: number) => Math.round(n * 100);
const naira = (k: number) => k / 100;

type LineLike = { kind: "ADVANCE" | "EXPENSE"; amount: number; receiptRef: string | null; voidedAt: Date | null };

/** Pure: totals over the lines that are not voided. */
export function cashTotals(lines: LineLike[]) {
  const live = lines.filter((l) => !l.voidedAt);
  const advanced = live.filter((l) => l.kind === "ADVANCE").reduce((s, l) => s + kobo(l.amount), 0);
  const spent = live.filter((l) => l.kind === "EXPENSE").reduce((s, l) => s + kobo(l.amount), 0);
  return {
    advanced: naira(advanced),
    spent: naira(spent),
    /** > 0: the driver owes the company; < 0: the company owes the driver. */
    balance: naira(advanced - spent),
    missingReceipts: live.filter((l) => l.kind === "EXPENSE" && !l.receiptRef).length,
    lines: live.length,
  };
}

async function loadTrip(tenantId: string, transportId: string) {
  const trip = await prisma.transport.findFirst({ where: { id: transportId, tenantId }, select: { id: true, status: true, cashSettlement: { select: { id: true } } } });
  if (!trip) throw new DomainError(404, "not_found", "Transport not found.");
  return trip;
}

function assertOpen(trip: { cashSettlement: { id: string } | null }) {
  if (trip.cashSettlement) throw new DomainError(409, "trip_cash_settled", "The driver's cash on this trip is settled. Reopen the settlement to change it.");
}

const view = (l: { id: string; kind: "ADVANCE" | "EXPENSE"; category: string; amount: Prisma.Decimal; occurredAt: Date; receiptRef: string | null; note: string | null; voidedAt: Date | null; voidReason: string | null; recordedById: string; source: string }) => ({
  id: l.id,
  kind: l.kind,
  category: l.category,
  amount: Number(l.amount),
  occurredAt: l.occurredAt.toISOString(),
  receiptRef: l.receiptRef,
  note: l.note,
  voidedAt: l.voidedAt?.toISOString() ?? null,
  voidReason: l.voidReason,
  recordedById: l.recordedById,
  /** STAFF, or DRIVER_LINK when the driver recorded it from the trip link. */
  source: l.source,
});
export type CashLineView = ReturnType<typeof view>;

/** The trip's cash lines, totals and settlement. */
export async function tripCash(tenantId: string, transportId: string) {
  const trip = await loadTrip(tenantId, transportId);
  const [lines, settlement] = await Promise.all([
    prisma.tripCashLine.findMany({ where: { tenantId, transportId }, orderBy: { occurredAt: "asc" } }),
    prisma.tripCashSettlement.findUnique({ where: { transportId } }),
  ]);
  const views = lines.map(view);
  return {
    tripStatus: trip.status,
    lines: views,
    totals: cashTotals(views.map((l) => ({ ...l, voidedAt: l.voidedAt ? new Date(l.voidedAt) : null }))),
    settlement: settlement
      ? { id: settlement.id, advanced: Number(settlement.advanced), spent: Number(settlement.spent), balance: Number(settlement.balance), missingReceipts: settlement.missingReceipts, method: settlement.method, note: settlement.note, settledAt: settlement.settledAt.toISOString(), settledById: settlement.settledById, status: settlement.status, approvedAt: settlement.approvedAt?.toISOString() ?? null, approvedById: settlement.approvedById }
      : null,
  };
}
export type TripCashView = Awaited<ReturnType<typeof tripCash>>;

export async function addCashLine(actor: TenantActor, transportId: string, input: AddCashLineInput, now = new Date()) {
  const trip = await loadTrip(actor.tenantId, transportId);
  assertOpen(trip);
  if (trip.status === "CANCELLED" && input.kind === "ADVANCE") throw new DomainError(409, "invalid_transition", "This trip is cancelled. Record what was spent, not new advances.");
  const at = input.occurredAt ? new Date(input.occurredAt) : now;
  if (at.getTime() > now.getTime() + 5 * 60_000) throw new DomainError(400, "validation_error", "That time is in the future.");
  const line = await prisma.tripCashLine.create({
    data: {
      tenantId: actor.tenantId,
      transportId,
      kind: input.kind,
      category: input.category,
      amount: new Prisma.Decimal(input.amount.toFixed(2)),
      occurredAt: at,
      receiptRef: input.receiptRef ?? null,
      note: input.note ?? null,
      recordedById: actor.userId,
    },
  });
  await postTripCashQuietly(actor.tenantId, transportId, actor.userId);
  return view(line);
}

export async function voidCashLine(actor: TenantActor, transportId: string, lineId: string, reason: string, now = new Date()) {
  const trip = await loadTrip(actor.tenantId, transportId);
  assertOpen(trip);
  const line = await prisma.tripCashLine.findFirst({ where: { id: lineId, tenantId: actor.tenantId, transportId } });
  if (!line) throw new DomainError(404, "not_found", "Cash line not found.");
  if (line.voidedAt) throw new DomainError(409, "invalid_transition", "This line is already voided.");
  const updated = await prisma.tripCashLine.update({ where: { id: line.id, tenantId: actor.tenantId }, data: { voidedAt: now, voidedById: actor.userId, voidReason: reason } });
  await postTripCashQuietly(actor.tenantId, transportId, actor.userId);
  return view(updated);
}

/** Pure (Q12): does a settlement of this balance need a second person? Above the limit, either way; 0 turns it off. */
export function needsSecondApprover(balance: number, limit: number) {
  return limit > 0 && Math.abs(balance) > limit;
}

/** Owners and staff with fleet payments rights, other than the settler: who can approve a pending settlement. */
async function tellApprovers(tenantId: string, exceptUserId: string, title: string, body: string) {
  try {
    const users = await prisma.tenantUser.findMany({
      where: { tenantId, status: "ACTIVE", id: { not: exceptUserId }, OR: [{ isOwner: true }, { fleetPermissions: { has: PERMISSIONS.TENANT_FLEET_PAYMENTS_WRITE.key } }] },
      select: { id: true },
    });
    if (users.length) await notifyInApp({ tenantId, module: "FLEET", title, body, userIds: users.map((u) => u.id) });
  } catch (err) {
    logger.warn({ err, tenantId }, "trip_cash_approval_notice_failed");
  }
}

/** Freeze the trip's cash: advanced, spent and the balance due either way. Above the policy amount it waits for a second person (Q12). */
export async function settleTripCash(actor: TenantActor, transportId: string, input: SettleCashInput, now = new Date()) {
  const trip = await loadTrip(actor.tenantId, transportId);
  assertOpen(trip);
  if (trip.status === "IN_TRANSIT") throw new DomainError(409, "trip_still_in_transit", "Settle the driver's cash once the trip is finished.");
  const lines = await prisma.tripCashLine.findMany({ where: { tenantId: actor.tenantId, transportId }, select: { kind: true, amount: true, receiptRef: true, voidedAt: true } });
  const totals = cashTotals(lines.map((l) => ({ ...l, amount: Number(l.amount) })));
  if (!totals.lines) throw new DomainError(400, "validation_error", "Nothing to settle: record the advances and spending first.");
  if (totals.missingReceipts && !input.acceptMissingReceipts) {
    throw new DomainError(409, "trip_cash_receipts_missing", `${totals.missingReceipts} expense line${totals.missingReceipts === 1 ? " has" : "s have"} no receipt. Attach them, or settle accepting the lines without one.`);
  }
  if (input.method === "WRITE_OFF" && !input.note) throw new DomainError(400, "validation_error", "Say why the balance is written off.");
  const limit = (await getTenantPolicy(actor.tenantId)).approvals.driverCashAmount;
  const pending = needsSecondApprover(totals.balance, limit);
  try {
    const settled = await prisma.tripCashSettlement.create({
      data: {
        tenantId: actor.tenantId,
        transportId,
        advanced: new Prisma.Decimal(totals.advanced.toFixed(2)),
        spent: new Prisma.Decimal(totals.spent.toFixed(2)),
        balance: new Prisma.Decimal(totals.balance.toFixed(2)),
        missingReceipts: totals.missingReceipts,
        method: input.method,
        note: input.note ?? null,
        settledAt: now,
        settledById: actor.userId,
        status: pending ? "PENDING_APPROVAL" : "SETTLED",
      },
    });
    if (pending) {
      const what = input.method === "WRITE_OFF" ? "write-off" : "settlement";
      await tellApprovers(actor.tenantId, actor.userId, `A driver cash ${what} needs your approval`, `₦${Math.abs(totals.balance).toLocaleString("en-NG")} on a trip is above the ₦${limit.toLocaleString("en-NG")} limit. Open the trip (${transportId}) to approve it or reopen it.`);
    } else {
      await postTripCashQuietly(actor.tenantId, transportId, actor.userId);
    }
    return settled;
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") throw new DomainError(409, "trip_cash_settled", "The driver's cash on this trip is already settled.");
    throw e;
  }
}

/** Q12: a second person approves a pending settlement; it then posts to the ledger like any settlement. */
export async function approveTripCash(actor: TenantActor, transportId: string, now = new Date()) {
  await loadTrip(actor.tenantId, transportId);
  const s = await prisma.tripCashSettlement.findFirst({ where: { tenantId: actor.tenantId, transportId } });
  if (!s) throw new DomainError(404, "not_found", "This trip's cash is not settled.");
  if (s.status !== "PENDING_APPROVAL") throw new DomainError(409, "trip_cash_not_pending", "This settlement is not waiting for approval.");
  await assertApproval({ ...actor }, "trip_cash.approve", { permission: PERMISSIONS.TENANT_FLEET_PAYMENTS_WRITE.key, recordedById: s.settledById, amount: Math.abs(Number(s.balance)) });
  const res = await prisma.tripCashSettlement.updateMany({ where: { id: s.id, tenantId: actor.tenantId, status: "PENDING_APPROVAL" }, data: { status: "SETTLED", approvedAt: now, approvedById: actor.userId } });
  if (res.count !== 1) throw new DomainError(409, "trip_cash_not_pending", "This settlement is not waiting for approval.");
  await postTripCashQuietly(actor.tenantId, transportId, actor.userId);
  return { ...s, status: "SETTLED" as const, approvedAt: now, approvedById: actor.userId };
}

/** Undo a settlement so the lines can be corrected (the settlement is kept in the audit log). A pending one is withdrawn or rejected. */
export async function reopenTripCash(actor: TenantActor, transportId: string) {
  await loadTrip(actor.tenantId, transportId);
  const existing = await prisma.tripCashSettlement.findUnique({ where: { transportId } });
  if (!existing || existing.tenantId !== actor.tenantId) throw new DomainError(404, "not_found", "This trip's cash is not settled.");
  await prisma.tripCashSettlement.delete({ where: { transportId } });
  await postTripCashQuietly(actor.tenantId, transportId, actor.userId);
  return existing;
}
