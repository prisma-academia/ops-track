import { prisma } from "@/lib/db/client";
import { applyPaidInvoice, type Tx } from "./activation";
import { buildInvoice, formatInvoiceNumber, type LineInput } from "./invoice-builder";
import { ZERO } from "./money";
import { couponLineForInvoice } from "./coupons";

export function vatBps(): number {
  const v = Number(process.env.BILLING_VAT_BPS ?? 750);
  return Number.isInteger(v) && v >= 0 && v <= 10_000 ? v : 750;
}

export type NewInvoice = {
  tenantId: string;
  subscriptionId: string | null;
  kind: "SUBSCRIPTION" | "RENEWAL" | "PRORATION" | "MANUAL";
  planVersionId?: string | null;
  /** Full add-on set this invoice buys (replaces subscription items when paid). */
  items?: Array<{ addonId: string; quantity: number }> | null;
  lines: LineInput[];
  periodStart?: Date | null;
  periodEnd?: Date | null;
  dueAt: Date;
};

/**
 * BIL-006: build, number and issue an invoice in one transaction. The
 * per-year counter row is incremented in the same transaction, so a rollback
 * never burns a number (gapless). ₦0 invoices are issued already PAID.
 */
export async function issueInvoiceTx(tx: Tx, input: NewInvoice, now = new Date()) {
  // CON-004: a live workspace coupon adds one DISCOUNT line (pre-VAT).
  const coupon = await couponLineForInvoice(tx, input);
  const built = buildInvoice(coupon ? [...input.lines, coupon.line] : input.lines, vatBps());
  const year = now.getUTCFullYear();
  const counter = await tx.billingInvoiceCounter.upsert({
    where: { year },
    create: { year, last: 1 },
    update: { last: { increment: 1 } },
  });
  const free = built.totalKobo === ZERO;
  const invoice = await tx.billingInvoice.create({
    data: {
      tenantId: input.tenantId,
      subscriptionId: input.subscriptionId,
      kind: input.kind,
      planVersionId: input.planVersionId ?? null,
      ...(input.items ? { itemsJson: input.items } : {}),
      ...(coupon ? { couponRedemptionId: coupon.redemptionId } : {}),
      number: formatInvoiceNumber(year, counter.last),
      status: free ? "PAID" : "OPEN",
      subtotalKobo: built.subtotalKobo,
      vatKobo: built.vatKobo,
      totalKobo: built.totalKobo,
      amountPaidKobo: ZERO,
      periodStart: input.periodStart ?? null,
      periodEnd: input.periodEnd ?? null,
      dueAt: input.dueAt,
      issuedAt: now,
      paidAt: free ? now : null,
      lines: {
        create: built.lines.map((l) => ({
          tenantId: input.tenantId,
          kind: l.kind,
          description: l.description,
          quantity: l.quantity,
          unitKobo: l.unitKobo,
          amountKobo: l.amountKobo,
        })),
      },
    },
  });
  if (free) await applyPaidInvoice(tx, invoice);
  return invoice;
}

export function issueInvoice(input: NewInvoice, now = new Date()) {
  return prisma.$transaction((tx) => issueInvoiceTx(tx, input, now));
}

/** Void open, unpaid invoices of a subscription (e.g. the tenant picked another plan before paying). */
export async function voidOpenUnpaidInvoices(tx: Tx, subscriptionId: string, kinds: string[]): Promise<number> {
  const r = await tx.billingInvoice.updateMany({
    where: { subscriptionId, status: "OPEN", amountPaidKobo: ZERO, kind: { in: kinds } },
    data: { status: "VOID", voidedAt: new Date() },
  });
  return r.count;
}
