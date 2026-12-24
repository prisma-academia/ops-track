import type { ClientInvoiceAdjustmentKind, ClientInvoiceStatus } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import type { Tx } from "@/lib/ledger/post";
import { postInvoiceAdjustmentQuietly } from "@/lib/ledger/client-invoice-adjustments";
import { recordTransition } from "@/lib/state/machine";
import { recordTaxEntry } from "@/lib/tax/entries";
import { getTenantPolicy } from "@/lib/tenant/policy";
import { businessDateOf } from "@/lib/shared/time";
import { moneyString, roundMoney, toDecimal, ZERO_MONEY, type DecimalInput, type Money } from "@/lib/shared/money";
import { queueCreditNoteEInvoiceQuietly } from "@/lib/tax/einvoice/service";

/**
 * Q1/Q2 (FIN-001/FIN-002): money a client no longer owes on an invoice.
 *
 *   - Credit note (owner only): real forgiveness of part or all of an issued
 *     invoice. Numbered CN-000001 per workspace; counts as settled on the
 *     invoice (amountPaid and creditedAmount), so a full credit note marks it
 *     paid. Posts Dr sales 4000 / Cr 1200.
 *   - Write-off (owner only, from overdue, through `actOnInvoice`): the unpaid
 *     balance. Posts Dr bad debts 6100 / Cr 1200.
 *
 * Both lower the client's debt (never below zero), so credit headroom
 * recovers, and leave a MANUAL_ADJUSTMENT row on the client's ledger. The
 * VAT share (pro rata to the invoice's VAT) of a credit note is always taken
 * off VAT output (R2-1). For a write-off it is taken off only when the tenant
 * policy `invoicing.reverseVatOnWriteOff` is on (off by default until the
 * accountant confirms); otherwise it is absorbed in 6100.
 * Mistakes are not credit notes: cancelling an unpaid issued invoice frees
 * its fills for the next cycle (Q1). Worker-safe: no next/* imports.
 */

/** Invoice states a credit note can be raised on. */
export const CREDITABLE_STATUSES: ClientInvoiceStatus[] = ["ISSUED", "UNPAID", "PART_PAID", "OVERDUE"];

/** The VAT share of `amount`, pro rata to the invoice's VAT, never above it. Pure. */
export function vatShare(amount: DecimalInput, invoiceTotal: DecimalInput, invoiceVat: DecimalInput): Money {
  const total = toDecimal(invoiceTotal);
  const vat = toDecimal(invoiceVat);
  if (total.lte(0) || vat.lte(0)) return ZERO_MONEY;
  const share = roundMoney(toDecimal(amount).times(vat).dividedBy(total));
  return share.gt(vat) ? roundMoney(vat) : share;
}

/** What is still owed on an invoice (total less payments and credit notes). Pure. */
export const invoiceOwed = (inv: { totalAmount: DecimalInput; amountPaid: DecimalInput }): Money => {
  const owed = roundMoney(toDecimal(inv.totalAmount).minus(toDecimal(inv.amountPaid)));
  return owed.isNegative() ? ZERO_MONEY : owed;
};

const naira = (m: Money) => `₦${Number(m.toFixed(2)).toLocaleString("en-NG", { minimumFractionDigits: 2 })}`;
const displayName = (c: { companyName: string | null; firstName: string | null; lastName: string | null }) =>
  c.companyName || [c.firstName, c.lastName].filter(Boolean).join(" ") || "Client";

/** Same row lock as recorded payments and wallet credit, so they never interleave. */
async function lockClient(tx: Tx, tenantId: string, clientId: string) {
  const locked = await tx.client.updateMany({ where: { id: clientId, tenantId }, data: { depositBalance: { increment: 0 } } });
  if (!locked.count) throw new DomainError(404, "not_found", "Client not found.");
}

type AdjustInput = {
  tenantId: string;
  invoice: { id: string; clientId: string; invoiceNumber: string; totalAmount: DecimalInput; vatAmount: DecimalInput; client: { companyName: string | null; firstName: string | null; lastName: string | null } };
  kind: ClientInvoiceAdjustmentKind;
  number?: string | null;
  amount: Money;
  reason: string;
  actorId: string;
  reverseVat: boolean;
  now: Date;
  timezone?: string;
};

/**
 * Inside the caller's transaction (client row already locked): write the
 * adjustment, lower the debt, note it on the client ledger and, when VAT is
 * reversed, record the negative VAT output entry. Returns the adjustment id.
 */
export async function recordInvoiceAdjustment(tx: Tx, i: AdjustInput) {
  const vat = vatShare(i.amount, i.invoice.totalAmount, i.invoice.vatAmount);
  const vatReversed = i.reverseVat && vat.gt(0);
  const adj = await tx.clientInvoiceAdjustment.create({
    data: {
      tenantId: i.tenantId, invoiceId: i.invoice.id, clientId: i.invoice.clientId, kind: i.kind, number: i.number ?? null,
      amount: moneyString(i.amount), vatAmount: moneyString(vat), vatReversed, reason: i.reason, createdById: i.actorId,
    },
    select: { id: true },
  });
  const client = await tx.client.findFirst({ where: { id: i.invoice.clientId, tenantId: i.tenantId }, select: { outstandingDebt: true } });
  const before = roundMoney(client?.outstandingDebt.toString() ?? 0);
  const reduce = before.lte(0) ? ZERO_MONEY : i.amount.gt(before) ? before : i.amount;
  const after = before.minus(reduce);
  if (reduce.gt(0)) await tx.client.update({ where: { id: i.invoice.clientId }, data: { outstandingDebt: { decrement: moneyString(reduce) } } });
  const what = i.kind === "CREDIT_NOTE" ? `Credit note ${i.number}` : "Write-off";
  await tx.clientWalletLedger.create({
    data: {
      tenantId: i.tenantId, clientId: i.invoice.clientId, type: "MANUAL_ADJUSTMENT", amount: moneyString(reduce),
      balanceBefore: moneyString(before), balanceAfter: moneyString(after), reference: i.number ?? adj.id,
      description: `${what} on ${i.invoice.invoiceNumber}: ${naira(i.amount)} no longer owed (${i.reason})`.slice(0, 500),
    },
  });
  if (vatReversed) {
    await recordTaxEntry(tx, {
      tenantId: i.tenantId, kind: "VAT", direction: "OUTPUT", sourceType: "ClientInvoiceAdjustment", sourceId: adj.id,
      sourceLabel: `${i.number ?? "Write-off"} (${i.invoice.invoiceNumber})`, partyType: "Client", partyId: i.invoice.clientId, partyName: displayName(i.invoice.client),
      baseAmount: moneyString(i.amount.minus(vat).negated()), taxAmount: moneyString(vat.negated()),
      businessDate: businessDateOf(i.now, i.timezone), createdById: i.actorId,
    });
  }
  return adj.id;
}

/** Q1: the owner forgives part or all of what is still owed on an issued invoice. R2-1: its VAT share always comes off VAT output. */
export async function issueCreditNote(input: { tenantId: string; invoiceId: string; amount: DecimalInput; reason: string; actorId: string; now?: Date }) {
  const now = input.now ?? new Date();
  const reason = input.reason.trim();
  if (!reason) throw new DomainError(400, "remark_required", "Give a reason.");
  const amount = roundMoney(input.amount);
  if (amount.lte(0)) throw new DomainError(400, "validation_error", "The credit note amount must be more than zero.");
  const policy = await getTenantPolicy(input.tenantId);
  const head = await prisma.clientInvoice.findFirst({ where: { id: input.invoiceId, tenantId: input.tenantId }, select: { clientId: true } });
  if (!head) throw new DomainError(404, "not_found", "Invoice not found.");

  const result = await prisma.$transaction(async (tx) => {
    await lockClient(tx, input.tenantId, head.clientId);
    const inv = await tx.clientInvoice.findFirst({
      where: { id: input.invoiceId, tenantId: input.tenantId },
      select: { id: true, clientId: true, status: true, invoiceNumber: true, totalAmount: true, vatAmount: true, amountPaid: true, client: { select: { companyName: true, firstName: true, lastName: true } } },
    });
    if (!inv) throw new DomainError(404, "not_found", "Invoice not found.");
    if (!CREDITABLE_STATUSES.includes(inv.status)) throw new DomainError(409, "invalid_transition", "A credit note can only be raised on an issued invoice that is not settled.");
    const owed = invoiceOwed(inv);
    if (amount.gt(owed)) throw new DomainError(409, "credit_exceeds_balance", `The credit note can be at most what is still owed (${naira(owed)}).`);
    const counter = await tx.clientInvoiceCounter.upsert({
      where: { tenantId: input.tenantId },
      create: { tenantId: input.tenantId, last: 0, lastCreditNote: 1 },
      update: { lastCreditNote: { increment: 1 } },
    });
    const number = `CN-${String(counter.lastCreditNote).padStart(6, "0")}`;
    const adjustmentId = await recordInvoiceAdjustment(tx, { tenantId: input.tenantId, invoice: inv, kind: "CREDIT_NOTE", number, amount, reason, actorId: input.actorId, reverseVat: true, now, timezone: policy.timezone });
    const settles = amount.equals(owed);
    const to: ClientInvoiceStatus = settles ? "PAID" : inv.status === "OVERDUE" ? "OVERDUE" : "PART_PAID";
    await tx.clientInvoice.update({
      where: { id: inv.id },
      data: {
        amountPaid: { increment: moneyString(amount) }, creditedAmount: { increment: moneyString(amount) }, status: to,
        ...(settles ? { paidAt: now, paymentRef: number } : {}),
      },
    });
    await recordTransition(tx, { tenantId: input.tenantId, aggregateType: "ClientInvoice", aggregateId: inv.id, action: "credit_note", fromState: inv.status, toState: to, actorId: input.actorId, reason: `${number} ${naira(amount)}: ${reason}` });
    return { adjustmentId, number, amount: moneyString(amount), invoiceNumber: inv.invoiceNumber, status: to, fromStatus: inv.status };
  });
  await postInvoiceAdjustmentQuietly(result.adjustmentId);
  // FIN-011 (R2-1): the credit note also goes to NRS when the invoice has (or is waiting for) an IRN.
  await queueCreditNoteEInvoiceQuietly(input.tenantId, result.adjustmentId);
  return result;
}

/**
 * Q2: inside `actOnInvoice`'s write-off transaction: write off what is still
 * owed. Re-reads the invoice under the client lock so a payment that landed
 * meanwhile is respected. Returns the adjustment id (null when nothing was owed).
 */
export async function writeOffInTx(tx: Tx, input: { tenantId: string; invoiceId: string; clientId: string; reason: string; actorId: string; now: Date; reverseVat: boolean; timezone?: string }) {
  await lockClient(tx, input.tenantId, input.clientId);
  const inv = await tx.clientInvoice.findFirst({
    where: { id: input.invoiceId, tenantId: input.tenantId },
    select: { id: true, clientId: true, status: true, invoiceNumber: true, totalAmount: true, vatAmount: true, amountPaid: true, client: { select: { companyName: true, firstName: true, lastName: true } } },
  });
  if (!inv) throw new DomainError(404, "not_found", "Invoice not found.");
  if (inv.status !== "OVERDUE") throw new DomainError(409, "invalid_transition", "Only an overdue invoice can be written off; it changed while you were looking.");
  const owed = invoiceOwed(inv);
  if (owed.lte(0)) return { adjustmentId: null, amount: ZERO_MONEY };
  const adjustmentId = await recordInvoiceAdjustment(tx, { tenantId: input.tenantId, invoice: inv, kind: "WRITE_OFF", amount: owed, reason: input.reason, actorId: input.actorId, reverseVat: input.reverseVat, now: input.now, timezone: input.timezone });
  return { adjustmentId, amount: owed };
}
