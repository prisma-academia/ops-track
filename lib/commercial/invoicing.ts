import { randomUUID } from "node:crypto";
import type { ClientInvoiceStatus } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { defineMachine, recordTransition } from "@/lib/state/machine";
import { roundMoney, sumMoney, toDecimal } from "@/lib/shared/money";
import { applyWalletCredit } from "./client-credit";
import { businessDateOf } from "@/lib/shared/time";
import { loadRules, pickRule, taxOn } from "@/lib/tax/rules";
import { postTaxEntryQuietly, recordTaxEntry, reverseTaxJournalsQuietly, voidTaxEntries } from "@/lib/tax/entries";
import { queueCancellationEInvoiceQuietly, submitEInvoiceQuietly } from "@/lib/tax/einvoice/service";
import { getTenantPolicy } from "@/lib/tenant/policy";
import { postInvoiceAdjustmentQuietly } from "@/lib/ledger/client-invoice-adjustments";
import { writeOffInTx } from "./invoice-adjustments";

/**
 * FIN-001 (L15): postpaid client invoices. A cycle job drafts one invoice per
 * postpaid client per completed billing cycle from the dispenses not yet
 * invoiced; the tenant reviews and issues it (number assigned then), and
 * unpaid issued invoices go overdue after their due date. Balances are not
 * touched here: dispenses already added to the client's debt.
 *
 * Q1 (FIN-001): cancelling a draft or an unpaid issued invoice frees its
 * fills, so the next cycle invoices them again (correct and reissue); the
 * debt stays, because the fuel is still owed. Real forgiveness is an owner
 * credit note (./invoice-adjustments). Q2 (FIN-002): writing off an overdue
 * invoice takes the unpaid balance off the client's debt and posts it to
 * bad debts 6100.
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
/** VAT on fuel sales when the workspace has no VAT rule (D-63: petroleum products are VAT-exempt today). FIN-011: rules set it per product. */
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
  // FIN-011: VAT rules per workspace, loaded once per workspace.
  const vatRules = new Map<string, Awaited<ReturnType<typeof loadRules>>>();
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
    if (!vatRules.has(c.tenantId)) vatRules.set(c.tenantId, await loadRules(c.tenantId, "VAT", "SALES"));
    const rules = vatRules.get(c.tenantId)!;
    const lines = orders.map((o) => {
      const amount = roundMoney(o.totalAmount.toString());
      const rule = pickRule(rules, { kind: "VAT", appliesTo: "SALES", itemCode: o.productType, day: businessDateOf(o.createdAt) });
      const rate = rule ? Number(rule.ratePercent.toString()) : FUEL_VAT_RATE;
      const vat = taxOn(amount, rate);
      return {
        tenantId: c.tenantId,
        fuelOrderId: o.id,
        dispensedAt: o.createdAt,
        description: `${o.productType} · ${o.vehicle.plateNumber} · ${o.station.name}`,
        productType: o.productType,
        liters: o.liters.toString(),
        pricePerLiter: o.pricePerLiter.toString(),
        amount: amount.toFixed(2),
        vatRate: rate,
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

const clientDisplayName = (c: { companyName: string | null; firstName: string | null; lastName: string | null }) =>
  c.companyName || [c.firstName, c.lastName].filter(Boolean).join(" ") || "Client";

function startOfDay(d: Date) {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

export async function actOnInvoice(input: { tenantId: string; invoiceId: string; action: Exclude<InvoiceAction, "mark_overdue">; actorId: string; reason?: string; now?: Date }) {
  const now = input.now ?? new Date();
  const inv = await prisma.clientInvoice.findFirst({ where: { id: input.invoiceId, tenantId: input.tenantId }, select: { id: true, status: true, amountPaid: true, clientId: true, subtotal: true, vatAmount: true, lines: { select: { amount: true, vatAmount: true, vatRate: true } }, client: { select: { paymentTermsDays: true, companyName: true, firstName: true, lastName: true } } } });
  if (!inv) throw new DomainError(404, "not_found", "Invoice not found.");
  const to = invoiceMachine.next(inv.status, input.action);
  const reason = input.reason?.trim() || null;
  if (input.action !== "issue" && !reason) throw new DomainError(400, "remark_required", "Give a reason.");
  if (input.action === "cancel" && toDecimal(inv.amountPaid.toString()).gt(0)) {
    throw new DomainError(409, "invalid_transition", "This invoice has payments or credit notes against it; raise a credit note for the rest instead.");
  }
  let taxEntryId: string | null = null;
  let voidedTax: { id: string; journalId: string | null }[] = [];
  let adjustmentId: string | null = null;
  // Q2: VAT reversal on write-off follows the tenant policy (off by default).
  const policy = input.action === "write_off" ? await getTenantPolicy(input.tenantId) : null;
  const updated = await prisma.$transaction(async (tx) => {
    let data: Record<string, unknown> = { status: to };
    let transitionReason = reason;
    if (input.action === "issue") {
      const counter = await tx.clientInvoiceCounter.upsert({
        where: { tenantId: input.tenantId },
        create: { tenantId: input.tenantId, last: 1 },
        update: { last: { increment: 1 } },
      });
      const invoiceNumber = `INV-${String(counter.last).padStart(6, "0")}`;
      data = { ...data, invoiceNumber, issuedAt: now, issuedById: input.actorId, dueAt: dueDateFor(now, inv.client.paymentTermsDays) };
      // FIN-011: VAT on the invoice is new debt (dispenses added only their own value) and VAT output owed to NRS.
      const vat = toDecimal(inv.vatAmount.toString());
      if (vat.gt(0)) {
        const rates = new Set(inv.lines.filter((l) => toDecimal(l.vatAmount.toString()).gt(0)).map((l) => l.vatRate.toString()));
        const taxable = sumMoney(inv.lines.filter((l) => toDecimal(l.vatAmount.toString()).gt(0)).map((l) => l.amount.toString()));
        const entry = await recordTaxEntry(tx, {
          tenantId: input.tenantId, kind: "VAT", direction: "OUTPUT", sourceType: "ClientInvoice", sourceId: inv.id, sourceLabel: invoiceNumber,
          partyType: "Client", partyId: inv.clientId, partyName: clientDisplayName(inv.client),
          baseAmount: taxable.toFixed(2), ratePercent: rates.size === 1 ? [...rates][0] : null, taxAmount: vat.toFixed(2),
          businessDate: businessDateOf(now), createdById: input.actorId,
        });
        taxEntryId = entry.id;
        await tx.client.update({ where: { id: inv.clientId }, data: { outstandingDebt: { increment: vat.toFixed(2) } } });
      }
    }
    if (input.action === "cancel" && inv.status !== "DRAFT") {
      // FIN-011: the VAT this invoice added comes off the debt and the VAT output journal is reversed.
      const voided = await voidTaxEntries(tx, { tenantId: input.tenantId, sourceType: "ClientInvoice", sourceId: inv.id });
      const vatBack = sumMoney(voided.map((v) => v.taxAmount));
      if (vatBack.gt(0)) await tx.client.update({ where: { id: inv.clientId }, data: { outstandingDebt: { decrement: vatBack.toFixed(2) } } });
      voidedTax = voided;
    }
    if (input.action === "cancel") {
      // Q1: free the dispenses (draft or issued) so the next cycle invoices them again.
      const freed = await tx.clientInvoiceLine.deleteMany({ where: { tenantId: input.tenantId, invoiceId: inv.id } });
      if (inv.status !== "DRAFT" && freed.count) transitionReason = `${reason} · ${freed.count} fill(s) freed for the next invoice`;
    }
    if (input.action === "write_off") {
      const w = await writeOffInTx(tx, { tenantId: input.tenantId, invoiceId: inv.id, clientId: inv.clientId, reason: reason!, actorId: input.actorId, now, reverseVat: policy?.invoicing.reverseVatOnWriteOff ?? false, timezone: policy?.timezone });
      adjustmentId = w.adjustmentId;
      data = { ...data, writtenOffAmount: w.amount.toFixed(2), writtenOffAt: now };
      transitionReason = `${reason} · ${w.amount.toFixed(2)} written off`;
    }
    const updated = await tx.clientInvoice.update({ where: { id: inv.id }, data });
    await recordTransition(tx, { tenantId: input.tenantId, aggregateType: "ClientInvoice", aggregateId: inv.id, action: input.action, fromState: inv.status, toState: to, actorId: input.actorId, reason: transitionReason });
    return updated;
  });
  if (voidedTax.length) await reverseTaxJournalsQuietly(input.tenantId, voidedTax, `Invoice cancelled: ${reason ?? "no reason recorded"}`, input.actorId);
  await postInvoiceAdjustmentQuietly(adjustmentId);
  // FIN-011: an invoice NRS already signed is reversed there with a credit note (NRS has no cancel).
  if (input.action === "cancel" && inv.status !== "DRAFT") await queueCancellationEInvoiceQuietly(input.tenantId, inv.id);
  if (input.action !== "issue") return updated;
  await postTaxEntryQuietly(taxEntryId);
  // FIN-011: NRS e-invoice (IRN and QR) when the workspace has it on; a failure waits in the retry queue.
  await submitEInvoiceQuietly(input.tenantId, inv.id);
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
