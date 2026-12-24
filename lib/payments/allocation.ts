/**
 * FIN-002 (W6): how a payment is spread over a client's open invoices. Pure.
 * A chosen invoice (paying from its page) is settled first, then the rest
 * oldest first (by issue date). Amounts are in kobo internally so nothing is
 * lost to rounding; whatever is left over is returned as `remainder`.
 */
export type OpenInvoice = { id: string; issuedAt: Date | null; createdAt: Date; total: number; paid: number };
export type Allocation = { invoiceId: string; amount: number; settles: boolean };

const kobo = (n: number) => Math.round(n * 100);

export function allocatePayment(amount: number, invoices: OpenInvoice[], chosenId?: string | null) {
  let left = kobo(amount);
  const ordered = [...invoices].sort((a, b) => {
    if (a.id === chosenId) return -1;
    if (b.id === chosenId) return 1;
    return (a.issuedAt ?? a.createdAt).getTime() - (b.issuedAt ?? b.createdAt).getTime();
  });
  const allocations: Allocation[] = [];
  for (const inv of ordered) {
    if (left <= 0) break;
    const due = kobo(inv.total) - kobo(inv.paid);
    if (due <= 0) continue;
    const take = Math.min(due, left);
    left -= take;
    allocations.push({ invoiceId: inv.id, amount: take / 100, settles: take === due });
  }
  return { allocations, remainder: left / 100 };
}

/** Kept in sync with lib/commercial/client-payments.ts PAYABLE_INVOICE_STATUSES. */
const PAYABLE = ["UNPAID", "ISSUED", "PART_PAID", "OVERDUE"] as const;

type Tx = {
  clientInvoice: {
    findMany(args: unknown): Promise<Array<{ id: string; issuedAt: Date | null; createdAt: Date; totalAmount: { toString(): string }; amountPaid: { toString(): string } }>>;
    update(args: unknown): Promise<unknown>;
  };
  clientInvoicePayment: { create(args: unknown): Promise<unknown> };
};

/**
 * Apply the debt-reducing part of a payment to the client's open invoices,
 * inside the caller's transaction (which already holds the client row lock).
 */
export async function applyToInvoices(tx: Tx, input: { tenantId: string; clientId: string; reference: string; amount: number; chosenInvoiceId?: string | null; now?: Date }) {
  if (input.amount <= 0) return { allocations: [] as Allocation[], remainder: 0 };
  const open = await tx.clientInvoice.findMany({
    where: { tenantId: input.tenantId, clientId: input.clientId, status: { in: [...PAYABLE] } },
    select: { id: true, issuedAt: true, createdAt: true, totalAmount: true, amountPaid: true },
  });
  const plan = allocatePayment(
    input.amount,
    open.map((i) => ({ id: i.id, issuedAt: i.issuedAt, createdAt: i.createdAt, total: Number(i.totalAmount.toString()), paid: Number(i.amountPaid.toString()) })),
    input.chosenInvoiceId,
  );
  for (const a of plan.allocations) {
    await tx.clientInvoicePayment.create({ data: { tenantId: input.tenantId, invoiceId: a.invoiceId, reference: input.reference, amount: a.amount } });
    await tx.clientInvoice.update({
      where: { id: a.invoiceId },
      data: {
        amountPaid: { increment: a.amount },
        ...(a.settles ? { status: "PAID", paidAt: input.now ?? new Date(), paymentRef: input.reference } : { status: "PART_PAID" }),
      },
    });
  }
  return plan;
}
