import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { recordTransition } from "@/lib/state/machine";
import { enqueue } from "@/lib/outbox";
import { FILL_VOIDED_EVENT } from "./fill-receipt";

/**
 * COM-002 (L14 FuelAuthorisation: Dispensed → Voided): a supervisor reverses a
 * fill that was recorded by mistake (wrong vehicle, pump failed, typed 500 for
 * 50). The reason is required; the money goes back in the same transaction
 * (prepaid: back to the wallet; postpaid: off the debt) with a wallet-ledger
 * line pointing at the fill. A fill already on an issued invoice can't be
 * voided here: that needs a credit note on the invoice. Worker-safe.
 */
export async function voidFill(input: { tenantId: string; orderId: string; actorId: string; reason?: string; now?: Date }) {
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
    await recordTransition(tx, { tenantId: input.tenantId, aggregateType: "ClientFuelOrder", aggregateId: o.id, action: "void", fromState: "DISPENSED", toState: "VOIDED", actorId: input.actorId, reason });
    // The client is told by the outbox once this commits.
    await enqueue(tx, { type: FILL_VOIDED_EVENT, tenantId: input.tenantId, aggregateType: "ClientFuelOrder", aggregateId: o.id, payload: { orderId: o.id }, dedupeKey: `fill-voided:${o.id}` });
    return { id: o.id, status: "VOIDED" as const, balanceAfter, amount };
  });
}
