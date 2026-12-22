import type { YusrTransactionStatus } from "@/lib/payments/yusr/client";

/**
 * BIL-002: pure money rules for applying provider payments to an invoice.
 * Everything is recomputed from absolute provider totals, so replaying any
 * event (or receiving them out of order) converges to the same state.
 * (BigInt() instead of literals: tsconfig targets ES2017.)
 */
const ZERO = BigInt(0);

export type AttemptStatus =
  | "PENDING"
  | "PAID"
  | "UNDERPAID"
  | "OVERPAID"
  | "EXPIRED"
  | "LATE_PAYMENT"
  | "CANCELLED"
  | "FAILED"
  | "REVERSED";

export function attemptStatusFromYusr(s: YusrTransactionStatus | string): AttemptStatus {
  switch (s) {
    case "paid":
      return "PAID";
    case "underpaid":
      return "UNDERPAID";
    case "overpaid":
      return "OVERPAID";
    case "expired":
      return "EXPIRED";
    case "late_payment":
      return "LATE_PAYMENT";
    case "cancelled":
      return "CANCELLED";
    case "failed":
      return "FAILED";
    case "reversed":
      return "REVERSED";
    default:
      return "PENDING";
  }
}

export type InvoiceStatus = "DRAFT" | "OPEN" | "PARTIALLY_PAID" | "PAID" | "VOID" | "UNCOLLECTIBLE";

export type ReconcileInput = {
  status: InvoiceStatus;
  totalKobo: bigint;
  /** amount_received of every attempt for this invoice (reversed attempts count 0). */
  receivedKobo: bigint[];
  /** Net credit already granted for this invoice's overpayments. */
  creditedKobo: bigint;
  /** Tenant credit already applied to this invoice (positive). */
  creditAppliedKobo?: bigint;
};

export type ReconcileResult = {
  status: InvoiceStatus;
  amountPaidKobo: bigint;
  /** Positive: grant credit. Negative: claw back credit (after a reversal). */
  creditDeltaKobo: bigint;
  /** Became PAID in this step (activate the subscription period). */
  becamePaid: boolean;
  /** Needs a human: money moved on a VOID/UNCOLLECTIBLE invoice, or a reversal of a paid invoice. */
  needsReview: boolean;
};

export function reconcileInvoice(input: ReconcileInput): ReconcileResult {
  const received =
    input.receivedKobo.reduce((a, b) => a + (b > ZERO ? b : ZERO), ZERO) + (input.creditAppliedKobo ?? ZERO);
  const total = input.totalKobo;

  if (input.status === "VOID" || input.status === "UNCOLLECTIBLE" || input.status === "DRAFT") {
    // Money on an invoice that should not be paid: all of it becomes credit.
    const delta = received - input.creditedKobo;
    return { status: input.status, amountPaidKobo: ZERO, creditDeltaKobo: delta, becamePaid: false, needsReview: received > ZERO };
  }

  const applied = received < total ? received : total;
  const excess = received - applied;
  const status: InvoiceStatus = applied >= total && total > ZERO ? "PAID" : applied > ZERO ? "PARTIALLY_PAID" : "OPEN";
  return {
    status,
    amountPaidKobo: applied,
    creditDeltaKobo: excess - input.creditedKobo,
    becamePaid: status === "PAID" && input.status !== "PAID",
    needsReview: input.status === "PAID" && status !== "PAID",
  };
}
