import { prisma } from "@/lib/db/client";
import { records } from "@/lib/db/repositories/records";
import { logger } from "@/lib/logger";
import { getTenantPolicy } from "@/lib/tenant/policy";
import { businessDateOf } from "@/lib/shared/time";
import { money } from "@/lib/shared/money";
import { postEvent } from "./events";
import { reverseJournal } from "./post";
import { supplierPrepayment, transporterPaid } from "./posting-rules";

/**
 * FIN-011 / DM-003 wiring: the cash part of fleet payments.
 *
 *   supplier payment     Dr supplier prepayments 1400 / Cr bank 1100 (cash 1000)
 *   transporter payment  Dr transporter payables 2010 / Cr bank 1100 (cash 1000)
 *
 * A supplier payment with WHT is two Transaction rows: the cash (posted here)
 * and the withheld part (no bank account; its tax entry posts Dr 1400 /
 * Cr 2210). Paying from a deposit already held moves no money, so it doesn't
 * post. One journal per payment, keyed `fleet-payment:<transaction id>`;
 * deleting the payment reverses it (dated the day of the delete).
 */
const key = (transactionId: string) => `fleet-payment:${transactionId}`;

export async function syncFleetPayment(transactionId: string) {
  const t = await records.transaction(transactionId, { id: true, tenantId: true, type: true, category: true, amount: true, paymentMethod: true, supplierId: true, transporterId: true, transportId: true, orderId: true, reference: true, createdAt: true });
  if (!t || t.type !== "OUTFLOW" || !money(String(t.amount)).gt(0)) return null;
  if (!t.paymentMethod || t.paymentMethod === "DEPOSIT") return null;
  const paidFrom = t.paymentMethod === "CASH" ? "cash" as const : "bank" as const;
  const memo = t.reference ? `Ref ${t.reference}`.slice(0, 200) : null;

  let rule = null;
  if (t.category === "SUPPLIER_PAYMENT" && t.supplierId) {
    // The withheld part of a WHT payment is its own row with a tax entry; that entry posts it.
    const wht = await prisma.taxEntry.findFirst({ where: { tenantId: t.tenantId, sourceType: "SupplierPayment", sourceId: t.id }, select: { id: true } });
    if (wht) return null;
    rule = supplierPrepayment({ amount: String(t.amount), supplierId: t.supplierId, orderId: t.orderId, paidFrom, memo });
  } else if (t.category === "TRANSPORT_PAYMENT" && t.transporterId) {
    rule = transporterPaid({ amount: String(t.amount), transporterId: t.transporterId, tripId: t.transportId, paidFrom, memo });
  }
  if (!rule) return null;
  const policy = await getTenantPolicy(t.tenantId);
  return postEvent(rule, { tenantId: t.tenantId, businessDate: businessDateOf(t.createdAt, policy.timezone), idempotencyKey: key(t.id), sourceId: t.id });
}

/** After the payment commits: post, but never fail the payment over it (`npm run ledger:sync` catches up). */
export async function postFleetPaymentQuietly(transactionId: string) {
  try {
    await syncFleetPayment(transactionId);
  } catch (err) {
    logger.error({ err, transactionId }, "ledger_fleet_payment_post_failed");
  }
}

/** The payment row was deleted: reverse its journal if one was posted. Never throws. */
export async function reverseFleetPaymentQuietly(tenantId: string, transactionId: string, actorId?: string | null) {
  try {
    const live = await prisma.journal.findFirst({ where: { tenantId, idempotencyKey: key(transactionId), status: "POSTED" }, select: { id: true } });
    if (!live) return;
    await reverseJournal({ tenantId, journalId: live.id, reason: "Payment deleted", createdById: actorId ?? null });
  } catch (err) {
    logger.error({ err, transactionId }, "ledger_fleet_payment_reverse_failed");
  }
}
