import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { recordTransition } from "@/lib/state/machine";
import { enqueue } from "@/lib/outbox";
import { FILL_VOIDED_EVENT } from "./fill-receipt";
import { getTenantPolicy } from "@/lib/tenant/policy";
import { businessDateOf } from "@/lib/shared/time";
import { FROZEN, asDate } from "@/lib/station/day";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { notifyInApp } from "@/lib/notifications/in-app";
import { formatMoney } from "@/lib/format";
import { logger } from "@/lib/logger";

/**
 * COM-002 (L14 FuelAuthorisation: Dispensed → Voided): a supervisor reverses a
 * fill that was recorded by mistake (wrong vehicle, pump failed, typed 500 for
 * 50). The reason is required; the money goes back in the same transaction
 * (prepaid: back to the wallet; postpaid: off the debt) with a wallet-ledger
 * line pointing at the fill. A fill already on an issued invoice can't be
 * voided here: that needs a credit note on the invoice. Worker-safe.
 */
export async function voidFill(input: { tenantId: string; orderId: string; actorId: string; reason?: string; now?: Date; /** Q8: the void approves another user's request. */ approvesRequestBy?: string | null }) {
  const reason = input.reason?.trim();
  if (!reason) throw new DomainError(400, "remark_required", "Say why the fill is voided; the client sees it.");
  const now = input.now ?? new Date();
  const o = await prisma.clientFuelOrder.findFirst({
    where: { id: input.orderId, tenantId: input.tenantId },
    select: {
      id: true, clientId: true, status: true, liters: true, productType: true, totalAmount: true,
      vehicle: { select: { plateNumber: true } }, station: { select: { name: true } },
      client: { select: { billingModel: true } }, invoiceLine: { select: { id: true } },
    },
  });
  if (!o) throw new DomainError(404, "not_found", "Fuel order not found.");
  if (o.status !== "DISPENSED") throw new DomainError(409, "invalid_transition", "Only a dispensed fill can be voided. Cancel a fill that hasn't been pumped instead.");
  if (o.invoiceLine) throw new DomainError(409, "fill_invoiced", "This fill is already on an invoice. Raise a credit note on the invoice instead of voiding it.");
  const amount = Number(o.totalAmount);

  return prisma.$transaction(async (tx) => {
    const n = await tx.clientFuelOrder.updateMany({
      where: { id: o.id, tenantId: input.tenantId, status: "DISPENSED" },
      data: { status: "VOIDED", voidedAt: now, voidedById: input.actorId, voidReason: reason },
    });
    if (!n.count) throw new DomainError(409, "invalid_transition", "Someone else has just voided this fill.");
    // Invoicing may have picked the fill up in the meantime.
    const line = await tx.clientInvoiceLine.findFirst({ where: { fuelOrderId: o.id }, select: { id: true } });
    if (line) throw new DomainError(409, "fill_invoiced", "This fill is already on an invoice. Raise a credit note on the invoice instead of voiding it.");

    // Lock the client row, then reverse on fresh numbers.
    await tx.client.updateMany({ where: { id: o.clientId, tenantId: input.tenantId }, data: { depositBalance: { increment: 0 } } });
    const fresh = await tx.client.findUniqueOrThrow({ where: { id: o.clientId }, select: { depositBalance: true, outstandingDebt: true } });
    const description = `Void: ${Number(o.liters)}L ${o.productType} to ${o.vehicle.plateNumber} at ${o.station.name} (${reason})`;
    let balanceAfter: number;
    if (o.client.billingModel === "PREPAID") {
      const before = Number(fresh.depositBalance);
      balanceAfter = Number((before + amount).toFixed(2));
      await tx.client.update({ where: { id: o.clientId }, data: { depositBalance: { increment: amount } } });
      await tx.clientWalletLedger.create({ data: { tenantId: input.tenantId, clientId: o.clientId, type: "MANUAL_ADJUSTMENT", amount, balanceBefore: before, balanceAfter, reference: o.id, description } });
    } else {
      const before = Number(fresh.outstandingDebt);
      // Never below zero: anything already paid against this fill stays as paid.
      const reduce = Math.min(amount, Math.max(0, before));
      balanceAfter = Number((before - reduce).toFixed(2));
      await tx.client.update({ where: { id: o.clientId }, data: { outstandingDebt: { decrement: reduce } } });
      await tx.clientWalletLedger.create({ data: { tenantId: input.tenantId, clientId: o.clientId, type: "MANUAL_ADJUSTMENT", amount: reduce, balanceBefore: before, balanceAfter, reference: o.id, description } });
    }
    await recordTransition(tx, { tenantId: input.tenantId, aggregateType: "ClientFuelOrder", aggregateId: o.id, action: input.approvesRequestBy ? "approve_void" : "void", fromState: "DISPENSED", toState: "VOIDED", actorId: input.actorId, reason: input.approvesRequestBy ? `${reason} (requested by another user, approved by a second person)` : reason });
    // The client is told by the outbox once this commits.
    await enqueue(tx, { type: FILL_VOIDED_EVENT, tenantId: input.tenantId, aggregateType: "ClientFuelOrder", aggregateId: o.id, payload: { orderId: o.id }, dedupeKey: `fill-voided:${o.id}` });
    return { id: o.id, status: "VOIDED" as const, balanceAfter, amount };
  });
}

/**
 * Q8 (COM-002, owner decision 2026-12-24): who may void a client's fill, and
 * until when.
 *
 *  - Non-owners can void a fill only while its station day is still open (not
 *    yet submitted, under review, approved or locked); afterwards only the
 *    owner can (409 `void_window_closed`).
 *  - A non-owner's void above the policy amount (`fills.voidSecondPersonAmount`,
 *    default ₦200,000; 0 = never) is recorded as a request and waits for a
 *    second person with client rights, or the owner. The requester can't
 *    approve their own request (403 `void_needs_second_person`). The request
 *    shows under "Today's client fills" and in the approvals list (Today).
 *  - Owners void at once.
 *
 * Money moves only when the void itself happens (`voidFill`).
 */
export type VoidActor = { tenantId: string; userId: string; isOwner: boolean };

async function loadForVoid(tenantId: string, orderId: string) {
  const o = await prisma.clientFuelOrder.findFirst({
    where: { id: orderId, tenantId },
    select: { id: true, status: true, stationId: true, totalAmount: true, dispensedAt: true, createdAt: true, voidRequestedById: true, voidRequestReason: true, invoiceLine: { select: { id: true } } },
  });
  if (!o) throw new DomainError(404, "not_found", "Fuel order not found.");
  if (o.status !== "DISPENSED") throw new DomainError(409, "invalid_transition", "Only a dispensed fill can be voided. Cancel a fill that hasn't been pumped instead.");
  if (o.invoiceLine) throw new DomainError(409, "fill_invoiced", "This fill is already on an invoice. Raise a credit note on the invoice instead of voiding it.");
  return o;
}

/** The fill's station day has been submitted (or later): only the owner may void it now. */
export async function fillDayClosed(tenantId: string, o: { stationId: string; dispensedAt: Date | null; createdAt: Date }) {
  const policy = await getTenantPolicy(tenantId);
  const day = businessDateOf(o.dispensedAt ?? o.createdAt, policy.timezone);
  const row = await prisma.stationDay.findFirst({ where: { tenantId, stationId: o.stationId, businessDate: asDate(day) }, select: { status: true } });
  return { day, closed: !!row && FROZEN.has(row.status), status: row?.status ?? null, policy };
}

export async function requestOrVoidFill(actor: VoidActor, orderId: string, reasonIn?: string, now = new Date()) {
  const reason = reasonIn?.trim();
  const o = await loadForVoid(actor.tenantId, orderId);
  const { day, closed, status, policy } = await fillDayClosed(actor.tenantId, o);
  if (!actor.isOwner && closed) {
    throw new DomainError(409, "void_window_closed", `The station day for ${day} is ${String(status).toLowerCase().replace(/_/g, " ")}, so only the owner can void this fill now.`);
  }

  // A request is waiting: a different person (or the owner) approves it by voiding.
  if (o.voidRequestedById) {
    if (o.voidRequestedById === actor.userId) {
      throw new DomainError(403, "void_needs_second_person", "You asked for this void. Someone else with client rights, or the owner, has to approve it.");
    }
    const requestReason = o.voidRequestReason ?? reason ?? "";
    const finalReason = reason && reason !== requestReason ? `${requestReason} (approved: ${reason})` : requestReason;
    const result = await voidFill({ tenantId: actor.tenantId, orderId: o.id, actorId: actor.userId, reason: finalReason, now, approvesRequestBy: o.voidRequestedById });
    return { ...result, requestedById: o.voidRequestedById };
  }

  const threshold = policy.fills.voidSecondPersonAmount;
  const amount = Number(o.totalAmount);
  if (!actor.isOwner && threshold > 0 && amount > threshold) {
    if (!reason) throw new DomainError(400, "remark_required", "Say why the fill is voided; the client sees it.");
    const requested = await prisma.$transaction(async (tx) => {
      const n = await tx.clientFuelOrder.updateMany({
        where: { id: o.id, tenantId: actor.tenantId, status: "DISPENSED", voidRequestedById: null },
        data: { voidRequestedAt: now, voidRequestedById: actor.userId, voidRequestReason: reason },
      });
      if (!n.count) throw new DomainError(409, "invalid_transition", "Someone else has just acted on this fill. Refresh and try again.");
      await recordTransition(tx, { tenantId: actor.tenantId, aggregateType: "ClientFuelOrder", aggregateId: o.id, action: "request_void", fromState: "DISPENSED", toState: "DISPENSED", actorId: actor.userId, reason });
      return { id: o.id, status: "VOID_REQUESTED" as const, amount, threshold };
    });
    await tellVoidApprovers(actor.tenantId, actor.userId, amount, reason);
    return requested;
  }

  return voidFill({ tenantId: actor.tenantId, orderId: o.id, actorId: actor.userId, reason, now });
}

/**
 * Q8 follow-up: an in-app notice to everyone who can approve a waiting void
 * (owners and other active staff with client rights), never the requester.
 * Best effort: the request stands even if the notice fails.
 */
async function tellVoidApprovers(tenantId: string, requesterId: string, amount: number, reason: string) {
  try {
    const users = await prisma.tenantUser.findMany({
      where: { tenantId, status: "ACTIVE", id: { not: requesterId }, OR: [{ isOwner: true }, { stationPermissions: { has: PERMISSIONS.TENANT_CLIENTS_WRITE.key } }] },
      select: { id: true },
    });
    if (!users.length) return;
    await notifyInApp({
      tenantId,
      module: "STATION",
      title: "A fill void needs your approval",
      body: `A colleague asked to void a client fill of ${formatMoney(amount)}: "${reason}". Approve or decline it on Client fills (Station → Clients → Dispense).`,
      userIds: users.map((u) => u.id),
    });
  } catch (err) {
    logger.warn({ err, tenantId }, "fill_void_request_notice_failed");
  }
}

/** Decline a waiting void request (or the requester withdraws it). The fill stays dispensed; nothing moves. */
export async function declineVoidRequest(actor: VoidActor, orderId: string, noteIn?: string) {
  const note = noteIn?.trim() || null;
  const o = await loadForVoid(actor.tenantId, orderId);
  if (!o.voidRequestedById) throw new DomainError(409, "void_request_missing", "There is no void request waiting on this fill.");
  const withdraw = o.voidRequestedById === actor.userId;
  if (!withdraw && !note) throw new DomainError(400, "remark_required", "Say why the void is declined; the person who asked sees it.");
  return prisma.$transaction(async (tx) => {
    const n = await tx.clientFuelOrder.updateMany({
      where: { id: o.id, tenantId: actor.tenantId, status: "DISPENSED", voidRequestedById: o.voidRequestedById },
      data: { voidRequestedAt: null, voidRequestedById: null, voidRequestReason: null },
    });
    if (!n.count) throw new DomainError(409, "invalid_transition", "Someone else has just acted on this fill. Refresh and try again.");
    await recordTransition(tx, { tenantId: actor.tenantId, aggregateType: "ClientFuelOrder", aggregateId: o.id, action: withdraw ? "withdraw_void" : "decline_void", fromState: "DISPENSED", toState: "DISPENSED", actorId: actor.userId, reason: note ?? `Withdrawn: ${o.voidRequestReason ?? ""}` });
    return { id: o.id, status: "DISPENSED" as const, declined: !withdraw, withdrawn: withdraw, requestedById: o.voidRequestedById, requestReason: o.voidRequestReason };
  });
}
