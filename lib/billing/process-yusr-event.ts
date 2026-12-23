import { prisma } from "@/lib/db/client";
import { runWithContext } from "@/lib/db/tenant-context";
import { logger } from "@/lib/logger";
import type { YusrEvent } from "@/lib/payments/yusr/webhook";
import { attemptStatusFromYusr, reconcileInvoice, type InvoiceStatus } from "./reconcile";
import { invalidateTenantAccess } from "./access";
import { applyPaidInvoice } from "./activation";
import { parseSettlement, recordSettlementTx } from "./settlements";

const ZERO = BigInt(0);
const MONEY_STATUSES = new Set(["PAID", "UNDERPAID", "OVERPAID", "LATE_PAYMENT", "REVERSED"]);

export type ProcessOutcome =
  | "processed"
  | "already_processed"
  | "ignored_unknown_reference"
  | "ignored_non_transaction"
  | "ignored_currency"
  | "ignored_mode";

/**
 * BIL-002: apply one stored Yusr event. Runs in platform context inside a
 * single transaction; the invoice row is locked while it is recomputed.
 * Idempotent: amounts are absolute, credit lines are keyed by state.
 */
export async function processYusrEvent(webhookEventId: string, expectedMode?: "test" | "live"): Promise<ProcessOutcome> {
  let touchedTenant: string | null = null;
  const outcome = await runWithContext({ mode: "platform", tenantId: null }, () =>
    prisma.$transaction(async (tx) => {
      const row = await tx.webhookEvent.findUnique({ where: { id: webhookEventId } });
      if (!row || row.processedAt) return "already_processed" as const;
      const done = async (outcome: ProcessOutcome, note?: string) => {
        await tx.webhookEvent.update({
          where: { id: row.id },
          data: { processedAt: new Date(), attempts: { increment: 1 }, lastError: note ?? null },
        });
        return outcome;
      };

      const event = row.payload as unknown as YusrEvent;
      const t = event.data?.transaction;
      if (event.type === "settlement.completed") {
        // BIL-015: store the statement and reconcile its lines against our payment attempts.
        if (expectedMode && event.mode && event.mode !== expectedMode) return done("ignored_mode", `event mode ${event.mode}`);
        const parsed = parseSettlement(event.data?.settlement);
        if (!parsed) return done("ignored_non_transaction", "settlement without an id");
        const r = await recordSettlementTx(tx, { settlement: parsed, mode: event.mode ?? null, webhookEventId: row.id, payload: event.data?.settlement });
        if (r.status === "NEEDS_REVIEW" && !r.duplicate) logger.warn({ settlementId: r.id, providerSettlementId: parsed.id }, "billing_settlement_needs_review");
        return done("processed", r.duplicate ? "settlement already recorded" : undefined);
      }
      if (!t) return done("ignored_non_transaction", "no transaction");
      if (expectedMode && event.mode && event.mode !== expectedMode) return done("ignored_mode", `event mode ${event.mode}`);
      if ((t.currency ?? "NGN") !== "NGN") return done("ignored_currency", `currency ${t.currency}`);

      const attempt = await tx.billingPaymentAttempt.findFirst({
        where: { OR: [{ providerTxnId: t.id }, { reference: t.reference }] },
      });
      // Not ours (e.g. a tenant's own client collections): acknowledge and move on.
      if (!attempt) return done("ignored_unknown_reference", `reference ${t.reference}`);
      touchedTenant = attempt.tenantId;

      const status = attemptStatusFromYusr(t.status);
      const received = BigInt(Math.max(0, Math.trunc(Number(t.amount_received ?? 0))));
      await tx.billingPaymentAttempt.update({
        where: { id: attempt.id },
        data: {
          status,
          providerTxnId: t.id,
          amountReceivedKobo: status === "REVERSED" ? ZERO : received,
          paidAt: t.paid_at ? new Date(t.paid_at) : attempt.paidAt,
          mode: event.mode ?? attempt.mode,
        },
      });

      if (!attempt.invoiceId) {
        // Credit top-up (reference cr_…): credit whatever arrived, once per amount.
        if (MONEY_STATUSES.has(status)) {
          const prior = await tx.tenantCreditEntry.aggregate({
            where: { tenantId: attempt.tenantId, invoiceId: null, reference: { startsWith: `topup:${attempt.id}:` } },
            _sum: { amountKobo: true },
          });
          const target = status === "REVERSED" ? ZERO : received;
          const delta = target - (prior._sum.amountKobo ?? ZERO);
          if (delta !== ZERO) {
            await tx.tenantCreditEntry.create({
              data: {
                tenantId: attempt.tenantId,
                type: delta > ZERO ? "TOPUP" : "ADJUSTMENT",
                amountKobo: delta,
                reference: `topup:${attempt.id}:${target}`,
                note: `Yusr ${t.id}`,
              },
            });
          }
        }
        return done("processed");
      }

      // Lock the invoice row for the recompute.
      await tx.billingInvoice.updateMany({ where: { id: attempt.invoiceId }, data: { updatedAt: new Date() } });
      const invoice = await tx.billingInvoice.findUnique({ where: { id: attempt.invoiceId } });
      if (!invoice) return done("processed", "invoice missing");
      const attempts = await tx.billingPaymentAttempt.findMany({
        where: { invoiceId: invoice.id },
        select: { amountReceivedKobo: true, status: true },
      });
      const credited = await tx.tenantCreditEntry.aggregate({
        where: { tenantId: invoice.tenantId, invoiceId: invoice.id, reference: { startsWith: `excess:${invoice.id}:` } },
        _sum: { amountKobo: true },
      });
      const applied = await tx.tenantCreditEntry.aggregate({
        where: { tenantId: invoice.tenantId, invoiceId: invoice.id, type: "APPLIED_TO_INVOICE" },
        _sum: { amountKobo: true },
      });
      const receivedAll = attempts.map((a) => (a.status === "REVERSED" ? ZERO : a.amountReceivedKobo));
      const r = reconcileInvoice({
        status: invoice.status as InvoiceStatus,
        totalKobo: invoice.totalKobo,
        receivedKobo: receivedAll,
        creditedKobo: credited._sum.amountKobo ?? ZERO,
        creditAppliedKobo: -(applied._sum.amountKobo ?? ZERO),
      });
      const now = new Date();
      await tx.billingInvoice.update({
        where: { id: invoice.id },
        data: {
          status: r.status,
          amountPaidKobo: r.amountPaidKobo,
          paidAt: r.becamePaid ? now : r.status === "PAID" ? invoice.paidAt : null,
        },
      });
      if (r.creditDeltaKobo !== ZERO) {
        const totalReceived = receivedAll.reduce((a, b) => a + b, ZERO);
        await tx.tenantCreditEntry.create({
          data: {
            tenantId: invoice.tenantId,
            type: r.creditDeltaKobo > ZERO ? (status === "LATE_PAYMENT" ? "LATE_PAYMENT" : "OVERPAYMENT") : "ADJUSTMENT",
            amountKobo: r.creditDeltaKobo,
            reference: `excess:${invoice.id}:${totalReceived}`,
            invoiceId: invoice.id,
            note: `Yusr ${t.id} (${t.status})`,
          },
        });
      }
      if (r.becamePaid) await applyPaidInvoice(tx, invoice);
      if (r.needsReview) {
        logger.warn({ invoiceId: invoice.id, tenantId: invoice.tenantId, txn: t.id, status: t.status }, "billing_payment_needs_review");
      }
      return done("processed", r.needsReview ? "needs_review" : undefined);
    }),
  );
  if (touchedTenant) invalidateTenantAccess(touchedTenant);
  return outcome;
}
