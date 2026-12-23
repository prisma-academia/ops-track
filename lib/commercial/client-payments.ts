import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/errors";
import { applyToInvoices } from "@/lib/payments/allocation";
import { postClientPaymentQuietly } from "@/lib/ledger/client-payments";
import { postTaxEntryQuietly, recordTaxEntry } from "@/lib/tax/entries";
import { businessDateOf } from "@/lib/shared/time";
import { checkLowBalance } from "./low-balance";

/**
 * D-06: client money is received outside the app (cash, transfer, POS,
 * cheque) and recorded here by staff. Replaces the Paystack webhook; the
 * ledger rules are the same: debt is paid down first, overpayment becomes
 * wallet credit, and the debt-reducing part settles open invoices (the chosen
 * one first, then oldest first).
 */
export type PaymentPurpose = "DEPOSIT" | "INVOICE_PAYMENT" | "DEBT_SETTLEMENT";
export type PaymentMethod = "CASH" | "TRANSFER" | "POS" | "CHEQUE";

/** Invoice statuses a payment can settle (UNPAID is the legacy issued state). */
export const PAYABLE_INVOICE_STATUSES = ["UNPAID", "ISSUED", "PART_PAID", "OVERDUE"];

export type LedgerLine = {
  type: "DEPOSIT" | "INVOICE_PAYMENT" | "DEBT_SETTLEMENT";
  amount: number;
  balanceBefore: number;
  balanceAfter: number;
  description: string;
};

export type WalletPlan = { depositBalance: number; outstandingDebt: number; markInvoicePaid: boolean; lines: LedgerLine[] };

const r2 = (n: number) => Math.round(n * 100) / 100;
const naira = (n: number) => `₦${n.toLocaleString("en-NG", { minimumFractionDigits: 2 })}`;
const METHOD_LABEL: Record<PaymentMethod, string> = { CASH: "cash", TRANSFER: "bank transfer", POS: "POS", CHEQUE: "cheque" };

/** New balances for a received payment. Pure; money is never dropped. */
export function planWalletEffect(input: {
  purpose: PaymentPurpose;
  amount: number;
  depositBalance: number;
  outstandingDebt: number;
  invoice?: { status: string; totalAmount: number } | null;
  method?: PaymentMethod;
}): WalletPlan {
  const amount = r2(input.amount);
  const via = input.method ? ` by ${METHOD_LABEL[input.method]}` : "";
  let deposit = r2(input.depositBalance);
  let debt = r2(input.outstandingDebt);
  const lines: LedgerLine[] = [];
  let markInvoicePaid = false;

  const credit = (value: number, why: string) => {
    if (value <= 0) return;
    const before = deposit;
    deposit = r2(deposit + value);
    lines.push({ type: "DEPOSIT", amount: value, balanceBefore: before, balanceAfter: deposit, description: why });
  };

  if (input.purpose === "DEPOSIT") {
    credit(amount, `Wallet deposit of ${naira(amount)}${via}`);
    return { depositBalance: deposit, outstandingDebt: debt, markInvoicePaid, lines };
  }

  const type = input.purpose;
  const applied = r2(Math.min(amount, debt));
  if (applied > 0) {
    const before = debt;
    debt = r2(debt - applied);
    lines.push({
      type, amount: applied, balanceBefore: before, balanceAfter: debt,
      description: `${type === "INVOICE_PAYMENT" ? "Invoice payment" : "Debt settlement"} of ${naira(applied)}${via}`,
    });
  }
  if (type === "INVOICE_PAYMENT" && input.invoice && PAYABLE_INVOICE_STATUSES.includes(input.invoice.status)) {
    markInvoicePaid = amount + 0.005 >= r2(input.invoice.totalAmount);
  }
  credit(r2(amount - applied), `Overpayment of ${naira(r2(amount - applied))} kept as wallet credit`);
  return { depositBalance: deposit, outstandingDebt: debt, markInvoicePaid, lines };
}

export type RecordPaymentInput = {
  tenantId: string;
  clientId: string;
  amount: number;
  purpose: PaymentPurpose;
  method: PaymentMethod;
  /** Bank/teller/POS reference. One payment per reference per business; generated when absent. */
  reference?: string | null;
  invoiceId?: string | null;
  note?: string | null;
  /** FIN-011: WHT the client withheld (they hand over a credit note instead of this cash). Settles debt with `amount`; never wallet credit. */
  whtWithheld?: number | null;
};

/** Record a payment received from a client. Call inside the tenant's request context. */
export async function recordClientPayment(input: RecordPaymentInput) {
  const { tenantId, clientId } = input;
  const cash = r2(input.amount);
  if (!(cash > 0)) throw new DomainError(400, "invalid_input", "The amount must be more than zero.");
  const wht = r2(input.whtWithheld ?? 0);
  if (wht < 0) throw new DomainError(400, "invalid_input", "WHT withheld can't be negative.");
  if (wht > 0 && input.purpose === "DEPOSIT") throw new DomainError(400, "wht_not_allowed", "WHT is withheld from invoice or debt payments, not wallet deposits.");
  // The client settled cash + WHT of their debt.
  const amount = r2(cash + wht);
  let taxEntryId: string | null = null;
  const reference = input.reference?.trim() || `PAY-${randomUUID()}`;

  const result = await prisma.$transaction(async (tx) => {
    // Serialise wallet changes for this client: a no-op UPDATE takes the row lock.
    const locked = await tx.client.updateMany({ where: { id: clientId, tenantId }, data: { depositBalance: { increment: 0 } } });
    if (locked.count === 0) throw new DomainError(404, "not_found", "Client not found.");

    const seen = await tx.clientWalletLedger.findFirst({ where: { tenantId, reference }, select: { id: true } });
    if (seen) throw new DomainError(409, "payment_already_recorded", `A payment with reference ${reference} is already recorded.`);

    const client = await tx.client.findUniqueOrThrow({ where: { id: clientId }, select: { depositBalance: true, outstandingDebt: true, companyName: true, firstName: true, lastName: true } });
    if (wht > 0 && wht > r2(Number(client.outstandingDebt)) + 0.005) throw new DomainError(400, "wht_exceeds_debt", "WHT withheld can't be more than what the client owes.");
    let invoice: { id: string; status: string; totalAmount: unknown } | null = null;
    if (input.purpose === "INVOICE_PAYMENT" && input.invoiceId) {
      invoice = await tx.clientInvoice.findFirst({ where: { id: input.invoiceId, tenantId, clientId }, select: { id: true, status: true, totalAmount: true } });
      if (!invoice) throw new DomainError(404, "not_found", "Invoice not found.");
      if (!PAYABLE_INVOICE_STATUSES.includes(invoice.status)) throw new DomainError(409, "invoice_not_payable", "This invoice can't take a payment.");
    }

    const plan = planWalletEffect({
      purpose: input.purpose, amount, method: input.method,
      depositBalance: Number(client.depositBalance), outstandingDebt: Number(client.outstandingDebt),
      invoice: invoice ? { status: invoice.status, totalAmount: Number(invoice.totalAmount) } : null,
    });
    await tx.client.update({ where: { id: clientId }, data: { depositBalance: plan.depositBalance, outstandingDebt: plan.outstandingDebt } });
    const note = input.note?.trim();
    const describe = (line: LedgerLine) => {
      const d = wht > 0 && line.type !== "DEPOSIT" ? `${line.description}, including ${naira(wht)} WHT withheld by the client` : line.description;
      return note ? `${d} (${note})` : d;
    };
    for (const line of plan.lines) {
      await tx.clientWalletLedger.create({
        data: { tenantId, clientId, type: line.type, amount: line.amount, balanceBefore: line.balanceBefore, balanceAfter: line.balanceAfter, reference, description: describe(line) },
      });
    }
    const toDebt = plan.lines.filter((l) => l.type !== "DEPOSIT").reduce((sum, l) => sum + l.amount, 0);
    if (wht > 0) {
      const entry = await recordTaxEntry(tx, {
        tenantId, kind: "WHT", direction: "WHT_CREDIT", sourceType: "ClientPayment", sourceId: reference, sourceLabel: reference,
        partyType: "Client", partyId: clientId, partyName: client.companyName || [client.firstName, client.lastName].filter(Boolean).join(" ") || "Client",
        baseAmount: r2(toDebt), ratePercent: toDebt > 0 ? r2((wht / toDebt) * 100) : null, taxAmount: wht, businessDate: businessDateOf(new Date()),
      });
      taxEntryId = entry.id;
    }
    await applyToInvoices(tx, { tenantId, clientId, reference, amount: toDebt, chosenInvoiceId: invoice?.id ?? null });
    return { reference, depositBalance: plan.depositBalance, outstandingDebt: plan.outstandingDebt, lines: plan.lines };
  }).catch((e) => {
    if ((e as { code?: string })?.code === "P2002") throw new DomainError(409, "payment_already_recorded", `A payment with reference ${reference} is already recorded.`);
    throw e;
  });

  // DM-003: the double-entry ledger, after the money is safely recorded.
  await postClientPaymentQuietly(tenantId, reference);
  // FIN-011: the withheld part never reached the bank (Dr WHT credits / Cr bank).
  await postTaxEntryQuietly(taxEntryId);
  // COM-004: a deposit back above the alert amount re-arms the low-balance alert.
  await checkLowBalance(clientId);
  return { ...result, cashReceived: cash, whtWithheld: wht };
}
