import { randomUUID } from "node:crypto";
import type { ClientInvoiceStatus } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { defineMachine, recordTransition } from "@/lib/state/machine";
import { roundMoney, sumMoney, toDecimal } from "@/lib/shared/money";
import { applyWalletCredit } from "./client-credit";

/**
 * FIN-001 (L15): postpaid client invoices. A cycle job drafts one invoice per
 * postpaid client per completed billing cycle from the dispenses not yet
 * invoiced; the tenant reviews and issues it (number assigned then), and
 * unpaid issued invoices go overdue after their due date. Balances are not
 * touched here: dispenses already added to the client's debt.
 * Worker-safe: no next/* imports.
 */
const DAY = 86_400_000;
/** Default days from issue to due date (D-63); each client can have its own (`Client.paymentTermsDays`). */
export const PAYMENT_TERMS_DAYS = 14;

/** Due date for an invoice issued now under the client's terms. Pure. */
export function dueDateFor(issuedAt: Date, paymentTermsDays: number | null | undefined) {
  const days = Number.isInteger(paymentTermsDays) && paymentTermsDays! >= 0 ? paymentTermsDays! : PAYMENT_TERMS_DAYS;
  return new Date(issuedAt.getTime() + days * DAY);
}
/** VAT on fuel sales (D-63: petroleum products are VAT-exempt today). */
export const FUEL_VAT_RATE = 0;

export const OPEN_INVOICE_STATUSES: ClientInvoiceStatus[] = ["UNPAID", "ISSUED", "PART_PAID", "OVERDUE"];

export type InvoiceAction = "issue" | "cancel" | "write_off" | "mark_overdue";
export const invoiceMachine = defineMachine<ClientInvoiceStatus, InvoiceAction>("client-invoice", {
  issue: { from: ["DRAFT"], to: "ISSUED", label: "Issue the invoice" },
  cancel: { from: ["DRAFT", "ISSUED", "UNPAID"], to: "CANCELLED", label: "Cancel the invoice" },
  write_off: { from: ["OVERDUE"], to: "WRITTEN_OFF", label: "Write the invoice off" },
  mark_overdue: { from: ["ISSUED", "UNPAID", "PART_PAID"], to: "OVERDUE", label: "Mark overdue" },
});

/** The cycle to invoice now: from the last invoice's end (or the client's start) to the latest whole-cycle boundary. Pure. */
export function dueCycle(start: Date, cycleDays: number, now: Date): { periodStart: Date; periodEnd: Date } | null {
  const len = Math.max(1, cycleDays) * DAY;
  const cycles = Math.floor((now.getTime() - start.getTime()) / len);
  if (cycles < 1) return null;
  return { periodStart: start, periodEnd: new Date(start.getTime() + cycles * len) };
}

/** Daily job: draft invoices for postpaid clients whose cycle has ended. */
export async function draftCycleInvoices(now = new Date(), scope: { tenantId?: string } = {}) {
  const clients = await prisma.client.findMany({
    where: { billingModel: "POSTPAID", status: "ACTIVE", ...(scope.tenantId ? { tenantId: scope.tenantId } : {}) },
    select: { id: true, tenantId: true, billingCycleDays: true, createdAt: true },
    take: 5_000,
  });
  let drafted = 0;
  for (const c of clients) {
    const last = await prisma.clientInvoice.findFirst({
      where: { tenantId: c.tenantId, clientId: c.id, status: { not: "CANCELLED" } },
      orderBy: { periodEnd: "desc" },
      select: { periodEnd: true },
    });
    const cycle = dueCycle(last?.periodEnd ?? startOfDay(c.createdAt), c.billingCycleDays, now);
    if (!cycle) continue;
    const orders = await prisma.clientFuelOrder.findMany({
      where: { tenantId: c.tenantId, clientId: c.id, status: "DISPENSED", createdAt: { lt: cycle.periodEnd }, invoiceLine: null },
      select: { id: true, createdAt: true, productType: true, liters: true, pricePerLiter: true, totalAmount: true, vehicle: { select: { plateNumber: true } }, station: { select: { name: true } } },
      orderBy: { createdAt: "asc" },
    });
    if (!orders.length) continue;
    const lines = orders.map((o) => {
      const amount = roundMoney(o.totalAmount.toString());
      const vat = roundMoney(amount.mul(FUEL_VAT_RATE).div(100));
      return {
        tenantId: c.tenantId,
        fuelOrderId: o.id,
        dispensedAt: o.createdAt,
        description: `${o.productType} · ${o.vehicle.plateNumber} · ${o.station.name}`,
        productType: o.productType,
        liters: o.liters.toString(),
        pricePerLiter: o.pricePerLiter.toString(),
        amount: amount.toFixed(2),
        vatRate: FUEL_VAT_RATE,
        vatAmount: vat.toFixed(2),
      };
    });
    const subtotal = sumMoney(lines.map((l) => l.amount));
    const vat = sumMoney(lines.map((l) => l.vatAmount));
    try {
      await prisma.clientInvoice.create({
        data: {
          tenantId: c.tenantId,
          clientId: c.id,
          invoiceNumber: `DRAFT-${randomUUID()}`,
          periodStart: cycle.periodStart,
          periodEnd: cycle.periodEnd,
          subtotal: subtotal.toFixed(2),
          vatAmount: vat.toFixed(2),
          totalAmount: subtotal.add(vat).toFixed(2),
          status: "DRAFT",
          lines: { create: lines },
        },
      });
      drafted++;
    } catch (e) {
      // A concurrent run drafted these dispenses first (unique fuelOrderId): skip.
      if ((e as { code?: string }).code !== "P2002") throw e;
    }
  }
  return { drafted };
}

function startOfDay(d: Date) {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

export async function actOnInvoice(input: { tenantId: string; invoiceId: string; action: Exclude<InvoiceAction, "mark_overdue">; actorId: string; reason?: string; now?: Date }) {
  const now = input.now ?? new Date();
  const inv = await prisma.clientInvoice.findFirst({ where: { id: input.invoiceId, tenantId: input.tenantId }, select: { id: true, status: true, amountPaid: true, clientId: true, client: { select: { paymentTermsDays: true } } } });
  if (!inv) throw new DomainError(404, "not_found", "Invoice not found.");
  const to = invoiceMachine.next(inv.status, input.action);
  const reason = input.reason?.trim() || null;
  if (input.action !== "issue" && !reason) throw new DomainError(400, "remark_required", "Give a reason.");
  if (input.action === "cancel" && toDecimal(inv.amountPaid.toString()).gt(0)) {
    throw new DomainError(409, "invalid_transition", "This invoice has payments against it; issue a credit note instead.");
  }
  const updated = await prisma.$transaction(async (tx) => {
    let data: Record<string, unknown> = { status: to };
    if (input.action === "issue") {
      const counter = await tx.clientInvoiceCounter.upsert({
        where: { tenantId: input.tenantId },
        create: { tenantId: input.tenantId, last: 1 },
        update: { last: { increment: 1 } },
      });
      data = { ...data, invoiceNumber: `INV-${String(counter.last).padStart(6, "0")}`, issuedAt: now, issuedById: input.actorId, dueAt: dueDateFor(now, inv.client.paymentTermsDays) };
    }
    if (input.action === "cancel" && inv.status === "DRAFT") {
      // Free the dispenses so the next cycle can invoice them.
      await tx.clientInvoiceLine.deleteMany({ where: { tenantId: input.tenantId, invoiceId: inv.id } });
    }
    const updated = await tx.clientInvoice.update({ where: { id: inv.id }, data });
    await recordTransition(tx, { tenantId: input.tenantId, aggregateType: "ClientInvoice", aggregateId: inv.id, action: input.action, fromState: inv.status, toState: to, actorId: input.actorId, reason });
    return updated;
  });
  if (input.action !== "issue") return updated;
  // FIN-002: wallet credit the client already holds pays the new invoice straight away.
  const credit = await applyWalletCredit({ tenantId: input.tenantId, clientId: inv.clientId, now });
  if (!credit.applied) return updated;
  return prisma.clientInvoice.findUniqueOrThrow({ where: { id: inv.id } });
}

/** Daily job: issued invoices past their due date become overdue. */
export async function markOverdueInvoices(now = new Date()) {
  const due = await prisma.clientInvoice.findMany({
    where: { status: { in: ["ISSUED", "UNPAID", "PART_PAID"] }, dueAt: { lt: now } },
    select: { id: true, tenantId: true, status: true },
    take: 5_000,
  });
  for (const inv of due) {
    await prisma.$transaction(async (tx) => {
      await tx.clientInvoice.update({ where: { id: inv.id }, data: { status: "OVERDUE" } });
      await recordTransition(tx, { tenantId: inv.tenantId, aggregateType: "ClientInvoice", aggregateId: inv.id, action: "mark_overdue", fromState: inv.status, toState: "OVERDUE", actorId: "system:invoice-overdue", reason: "Due date passed" });
    });
  }
  return { overdue: due.length };
}
