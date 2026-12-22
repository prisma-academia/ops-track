import { prisma } from "@/lib/db/client";
import type { Prisma } from "@/lib/generated/prisma/client";
import { applyPaidInvoice, lockTenantBilling, type Tx } from "./activation";
import { ZERO } from "./money";

type CreditDb = Tx | Prisma.TransactionClient | typeof prisma;

/** BIL-009: tenant credit balance = SUM of the append-only ledger (kobo). */
export async function creditBalanceKobo(db: CreditDb, tenantId: string): Promise<bigint> {
  const agg = await (db as Tx).tenantCreditEntry.aggregate({ where: { tenantId }, _sum: { amountKobo: true } });
  return agg._sum.amountKobo ?? ZERO;
}

export type SettleResult = "settled" | "insufficient" | "not_open";

/**
 * Pay an invoice entirely from credit (no partial application, so every
 * invoice is paid by one source and reconciliation stays simple). Idempotent
 * through the ledger's (tenantId, type, reference) unique key.
 */
export async function settleInvoiceFromCreditTx(tx: Tx, invoiceId: string): Promise<SettleResult> {
  const head = await tx.billingInvoice.findUnique({ where: { id: invoiceId }, select: { tenantId: true } });
  if (!head) return "not_open";
  await lockTenantBilling(tx, head.tenantId);
  await tx.billingInvoice.updateMany({ where: { id: invoiceId }, data: { updatedAt: new Date() } });
  const invoice = await tx.billingInvoice.findUniqueOrThrow({ where: { id: invoiceId } });
  if (invoice.status !== "OPEN" || invoice.amountPaidKobo !== ZERO) return "not_open";
  const due = invoice.totalKobo;
  if ((await creditBalanceKobo(tx, invoice.tenantId)) < due) return "insufficient";
  await tx.tenantCreditEntry.create({
    data: {
      tenantId: invoice.tenantId,
      type: "APPLIED_TO_INVOICE",
      amountKobo: -due,
      reference: `apply:${invoice.id}`,
      invoiceId: invoice.id,
      note: `Paid ${invoice.number ?? invoice.id} from credit`,
    },
  });
  const now = new Date();
  await tx.billingInvoice.update({ where: { id: invoice.id }, data: { status: "PAID", amountPaidKobo: due, paidAt: now } });
  await applyPaidInvoice(tx, invoice);
  return "settled";
}

export function settleInvoiceFromCredit(invoiceId: string): Promise<SettleResult> {
  return prisma.$transaction((tx) => settleInvoiceFromCreditTx(tx, invoiceId));
}
