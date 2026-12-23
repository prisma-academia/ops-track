import crypto from "node:crypto";
import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { logger } from "@/lib/logger";
import { platformYusr, type YusrClient, type YusrTransaction } from "@/lib/payments/yusr/client";
import { koboJson, ZERO } from "./money";
import { isFeatureEnabled } from "@/lib/ops/flags";

/**
 * BIL-007: start (or resume) paying an invoice through Yusr. One live
 * attempt per invoice: a pending/underpaid attempt with >10 min left is
 * reused so the payer keeps the same account number; otherwise attempt n+1
 * with reference inv_<invoiceId>_<n> and Idempotency-Key pay-<invoiceId>-<n>.
 * The attempt row is written BEFORE calling Yusr so the webhook can always
 * match the reference, even if our process dies mid-request.
 */
export type PaymentInstructions = {
  attemptId: string;
  reference: string;
  status: string;
  amountKobo: string;
  checkoutUrl: string | null;
  transfer: { accountNumber: string; bankName: string; accountName: string; amountKobo: string; expiresAt: string } | null;
  expiresAt: string | null;
  mode: string;
};

type Payer = { name: string; email: string; phone?: string };

const REUSE_MIN_LEFT_MS = 10 * 60_000;

function instructions(
  attempt: { id: string; reference: string; status: string; amountKobo: bigint; checkoutUrl: string | null; expiresAt: Date | null; mode: string },
  txn: YusrTransaction | null,
): PaymentInstructions {
  return {
    attemptId: attempt.id,
    reference: attempt.reference,
    status: txn?.status ?? attempt.status.toLowerCase(),
    amountKobo: koboJson(attempt.amountKobo)!,
    checkoutUrl: txn?.checkout_url ?? attempt.checkoutUrl,
    transfer: txn?.payment
      ? {
          accountNumber: txn.payment.account_number,
          bankName: txn.payment.bank_name,
          accountName: txn.payment.account_name,
          amountKobo: String(txn.payment.amount),
          expiresAt: txn.payment.expires_at,
        }
      : null,
    expiresAt: attempt.expiresAt?.toISOString() ?? null,
    mode: attempt.mode,
  };
}

/** CON-011: the "payments" kill switch (global, the workspace's plan, or the workspace) stops new Yusr payments. */
async function assertPaymentsOn(tenantId: string) {
  if (!(await isFeatureEnabled(tenantId, "payments"))) {
    throw new DomainError(503, "payments_paused", "Online payment is paused for a short while. Please try again later, or pay from your OpsTrack credit.");
  }
}

function requireYusr(yusr?: YusrClient | null): YusrClient {
  const c = yusr ?? platformYusr();
  if (!c) throw new DomainError(503, "billing_not_configured", "Online payment is not available yet. Contact support.");
  return c;
}

export async function startInvoicePayment(
  invoiceId: string,
  payer: Payer,
  opts: { expiresIn?: number; yusr?: YusrClient | null; now?: Date; _retry?: boolean } = {},
): Promise<PaymentInstructions> {
  const yusr = requireYusr(opts.yusr);
  const now = opts.now ?? new Date();
  const invoice = await prisma.billingInvoice.findUnique({ where: { id: invoiceId } });
  if (!invoice || (invoice.status !== "OPEN" && invoice.status !== "PARTIALLY_PAID")) {
    throw new DomainError(409, "invoice_not_payable", "This invoice is not open for payment.");
  }
  const due = invoice.totalKobo - invoice.amountPaidKobo;
  if (due <= ZERO) throw new DomainError(409, "invoice_not_payable", "Nothing is due on this invoice.");
  await assertPaymentsOn(invoice.tenantId);

  const latest = await prisma.billingPaymentAttempt.findFirst({ where: { invoiceId }, orderBy: { attempt: "desc" } });
  if (
    latest?.providerTxnId &&
    (latest.status === "PENDING" || latest.status === "UNDERPAID") &&
    latest.expiresAt &&
    latest.expiresAt.getTime() - now.getTime() > REUSE_MIN_LEFT_MS
  ) {
    const txn = await yusr.retrieveTransaction(latest.providerTxnId).catch(() => null);
    if (!txn || txn.status === "pending" || txn.status === "underpaid") return instructions(latest, txn);
  }

  const n = (latest?.attempt ?? 0) + 1;
  const reference = `inv_${invoice.id}_${n}`;
  let attempt;
  try {
    attempt = await prisma.billingPaymentAttempt.create({
      data: { tenantId: invoice.tenantId, invoiceId, attempt: n, reference, amountKobo: due, mode: yusr.mode },
    });
  } catch (e) {
    // Two clicks at once: the other request owns attempt n; resume it.
    if ((e as { code?: string }).code === "P2002" && !opts._retry) return startInvoicePayment(invoiceId, payer, { ...opts, _retry: true });
    throw e;
  }

  try {
    const txn = await yusr.createOrGetTransaction(
      {
        amount: Number(due),
        reference,
        customer: payer,
        settlement_account: process.env.YUSR_SETTLEMENT_ACCOUNT || undefined,
        description: `OpsTrack invoice ${invoice.number ?? invoice.id}`,
        expires_in: opts.expiresIn ?? 86_400,
        metadata: { tenantId: invoice.tenantId, invoiceId: invoice.id, kind: invoice.kind.toLowerCase() },
      },
      `pay-${invoice.id}-${n}`,
    );
    attempt = await prisma.billingPaymentAttempt.update({
      where: { id: attempt.id },
      data: {
        providerTxnId: txn.id,
        checkoutUrl: txn.checkout_url ?? null,
        expiresAt: new Date(txn.payment?.expires_at ?? txn.expires_at),
        mode: txn.mode ?? yusr.mode,
      },
    });
    // Keep one live account per invoice: cancel the superseded pending one (best effort).
    if (latest?.providerTxnId && latest.status === "PENDING") {
      void yusr.cancelTransaction(latest.providerTxnId).catch(() => undefined);
    }
    return instructions(attempt, txn);
  } catch (e) {
    await prisma.billingPaymentAttempt.update({ where: { id: attempt.id }, data: { status: "FAILED" } }).catch(() => undefined);
    logger.error({ err: e, invoiceId, reference }, "yusr_create_transaction_failed");
    throw new DomainError(502, "payment_provider_error", "Could not start the payment. Try again in a minute.");
  }
}

export const TOPUP_MIN_KOBO = BigInt(100_000); // ₦1,000
export const TOPUP_MAX_KOBO = BigInt(5_000_000_000); // ₦50,000,000

/** BIL-009: prepay OpsTrack credit (auto-settles renewals). */
export async function startCreditTopUp(
  tenantId: string,
  amountKobo: bigint,
  payer: Payer,
  opts: { yusr?: YusrClient | null } = {},
): Promise<PaymentInstructions> {
  const yusr = requireYusr(opts.yusr);
  if (amountKobo < TOPUP_MIN_KOBO || amountKobo > TOPUP_MAX_KOBO) {
    throw new DomainError(400, "invalid_amount", "Top up between ₦1,000 and ₦50,000,000.");
  }
  await assertPaymentsOn(tenantId);
  const reference = `cr_${tenantId}_${Date.now().toString(36)}${crypto.randomBytes(3).toString("hex")}`.slice(0, 100);
  let attempt = await prisma.billingPaymentAttempt.create({
    data: { tenantId, invoiceId: null, reference, amountKobo, mode: yusr.mode },
  });
  try {
    const txn = await yusr.createOrGetTransaction(
      {
        amount: Number(amountKobo),
        reference,
        customer: payer,
        settlement_account: process.env.YUSR_SETTLEMENT_ACCOUNT || undefined,
        description: "OpsTrack credit top-up",
        expires_in: 86_400,
        metadata: { tenantId, kind: "credit_topup" },
      },
      reference,
    );
    attempt = await prisma.billingPaymentAttempt.update({
      where: { id: attempt.id },
      data: { providerTxnId: txn.id, checkoutUrl: txn.checkout_url ?? null, expiresAt: new Date(txn.payment?.expires_at ?? txn.expires_at) },
    });
    return instructions(attempt, txn);
  } catch (e) {
    await prisma.billingPaymentAttempt.update({ where: { id: attempt.id }, data: { status: "FAILED" } }).catch(() => undefined);
    logger.error({ err: e, tenantId }, "yusr_topup_failed");
    throw new DomainError(502, "payment_provider_error", "Could not start the top-up. Try again in a minute.");
  }
}
