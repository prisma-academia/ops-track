import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/db/client";
import { applyToInvoices } from "@/lib/payments/allocation";
import { postClientCreditQuietly } from "@/lib/ledger/client-payments";
import type { ClientInvoiceStatus } from "@/lib/generated/prisma/client";

/**
 * FIN-002 (W6): a postpaid client's wallet credit (an earlier overpayment)
 * is moved onto their open invoices, oldest first: the deposit goes down,
 * the debt goes down by the same amount and the invoices are settled. No
 * money moves, so the ledger posting is Dr 2100 / Cr 1200. Runs when an
 * invoice is issued and in the daily invoicing job. Worker-safe (no next/*).
 */
/** Same as OPEN_INVOICE_STATUSES in ./invoicing (not imported: invoicing calls this module). */
const OPEN_INVOICE_STATUSES: ClientInvoiceStatus[] = ["UNPAID", "ISSUED", "PART_PAID", "OVERDUE"];
const r2 = (n: number) => Math.round(n * 100) / 100;
const naira = (n: number) => `₦${n.toLocaleString("en-NG", { minimumFractionDigits: 2 })}`;

/** How much credit can be applied now. Pure. */
export function creditToApply(input: { depositBalance: number; outstandingDebt: number; openInvoiceBalance: number }) {
  return Math.max(0, r2(Math.min(input.depositBalance, input.outstandingDebt, input.openInvoiceBalance)));
}

export async function applyWalletCredit(input: { tenantId: string; clientId: string; now?: Date }) {
  const { tenantId, clientId } = input;
  const reference = `CREDIT-${randomUUID()}`;
  const applied = await prisma.$transaction(async (tx) => {
    // Same row lock as recorded payments, so the two never interleave.
    const locked = await tx.client.updateMany({ where: { id: clientId, tenantId }, data: { depositBalance: { increment: 0 } } });
    if (locked.count === 0) return 0;
    const client = await tx.client.findUniqueOrThrow({ where: { id: clientId }, select: { billingModel: true, depositBalance: true, outstandingDebt: true } });
    if (client.billingModel !== "POSTPAID") return 0;
    const deposit = Number(client.depositBalance);
    const debt = Number(client.outstandingDebt);
    if (deposit <= 0 || debt <= 0) return 0;
    const open = await tx.clientInvoice.findMany({
      where: { tenantId, clientId, status: { in: OPEN_INVOICE_STATUSES } },
      select: { totalAmount: true, amountPaid: true },
    });
    const owedOnInvoices = r2(open.reduce((sum, i) => sum + Number(i.totalAmount) - Number(i.amountPaid), 0));
    const amount = creditToApply({ depositBalance: deposit, outstandingDebt: debt, openInvoiceBalance: owedOnInvoices });
    if (amount <= 0) return 0;

    const depositAfter = r2(deposit - amount);
    const debtAfter = r2(debt - amount);
    await tx.client.update({ where: { id: clientId }, data: { depositBalance: depositAfter, outstandingDebt: debtAfter } });
    await tx.clientWalletLedger.create({
      data: {
        tenantId, clientId, type: "CREDIT_APPLIED", amount, balanceBefore: deposit, balanceAfter: depositAfter, reference,
        description: `Wallet credit of ${naira(amount)} applied to open invoices; balance owed now ${naira(debtAfter)}`,
      },
    });
    await applyToInvoices(tx, { tenantId, clientId, reference, amount, now: input.now });
    return amount;
  });
  if (applied > 0) await postClientCreditQuietly(tenantId, reference);
  return { applied, reference: applied > 0 ? reference : null };
}

/** Daily job: every postpaid client holding credit while invoices are open. */
export async function applyAllWalletCredit(now = new Date(), scope: { tenantId?: string } = {}) {
  const clients = await prisma.client.findMany({
    where: {
      billingModel: "POSTPAID", depositBalance: { gt: 0 }, outstandingDebt: { gt: 0 },
      invoices: { some: { status: { in: OPEN_INVOICE_STATUSES } } },
      ...(scope.tenantId ? { tenantId: scope.tenantId } : {}),
    },
    select: { id: true, tenantId: true },
    take: 5_000,
  });
  let creditApplied = 0;
  for (const c of clients) {
    const r = await applyWalletCredit({ tenantId: c.tenantId, clientId: c.id, now });
    if (r.applied > 0) creditApplied++;
  }
  return { creditApplied };
}
