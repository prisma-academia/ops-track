import crypto from "node:crypto";

/**
 * SEC-009: Paystack webhook helpers. Pure functions so the money rules are
 * unit-tested; the route applies the plan inside one DB transaction.
 */

export function verifyPaystackSignature(rawBody: string, signature: string | null, secret: string): boolean {
  if (!secret || !signature) return false;
  const expected = crypto.createHmac("sha512", secret).update(rawBody).digest("hex");
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(signature.trim().toLowerCase(), "utf8");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export type PaystackPurpose = "CLIENT_DEPOSIT" | "INVOICE_PAYMENT" | "DEBT_SETTLEMENT";

export function isPaystackPurpose(v: unknown): v is PaystackPurpose {
  return v === "CLIENT_DEPOSIT" || v === "INVOICE_PAYMENT" || v === "DEBT_SETTLEMENT";
}

export type LedgerLine = {
  type: "PAYSTACK_DEPOSIT" | "INVOICE_PAYMENT" | "DEBT_SETTLEMENT";
  /** Positive amount in naira (2dp). */
  amount: number;
  balanceBefore: number;
  balanceAfter: number;
  description: string;
};

export type WalletPlan = {
  depositBalance: number;
  outstandingDebt: number;
  markInvoicePaid: boolean;
  lines: LedgerLine[];
};

const r2 = (n: number) => Math.round(n * 100) / 100;
const naira = (n: number) => `₦${n.toLocaleString("en-NG", { minimumFractionDigits: 2 })}`;

/**
 * Work out the new balances for a successful charge. Money is never dropped:
 * whatever exceeds the outstanding debt becomes wallet credit.
 */
/** FIN-001: invoice statuses a payment can settle (UNPAID is the legacy issued state). */
export const PAYABLE_INVOICE_STATUSES = ["UNPAID", "ISSUED", "PART_PAID", "OVERDUE"];

export function planWalletEffect(input: {
  purpose: PaystackPurpose;
  amount: number;
  depositBalance: number;
  outstandingDebt: number;
  invoice?: { status: string; totalAmount: number } | null;
}): WalletPlan {
  const amount = r2(input.amount);
  let deposit = r2(input.depositBalance);
  let debt = r2(input.outstandingDebt);
  const lines: LedgerLine[] = [];
  let markInvoicePaid = false;

  const credit = (value: number, why: string) => {
    if (value <= 0) return;
    const before = deposit;
    deposit = r2(deposit + value);
    lines.push({ type: "PAYSTACK_DEPOSIT", amount: value, balanceBefore: before, balanceAfter: deposit, description: why });
  };

  if (input.purpose === "CLIENT_DEPOSIT") {
    credit(amount, `Paystack wallet top-up of ${naira(amount)}`);
    return { depositBalance: deposit, outstandingDebt: debt, markInvoicePaid, lines };
  }

  // INVOICE_PAYMENT and DEBT_SETTLEMENT both pay down debt first.
  const type = input.purpose === "INVOICE_PAYMENT" ? "INVOICE_PAYMENT" : "DEBT_SETTLEMENT";
  const applied = r2(Math.min(amount, debt));
  if (applied > 0) {
    const before = debt;
    debt = r2(debt - applied);
    lines.push({
      type,
      amount: applied,
      balanceBefore: before,
      balanceAfter: debt,
      description: type === "INVOICE_PAYMENT" ? `Paystack invoice payment of ${naira(applied)}` : `Paystack debt settlement of ${naira(applied)}`,
    });
  }
  if (input.purpose === "INVOICE_PAYMENT" && input.invoice && PAYABLE_INVOICE_STATUSES.includes(input.invoice.status)) {
    markInvoicePaid = amount + 0.005 >= r2(input.invoice.totalAmount);
  }
  credit(r2(amount - applied), `Overpayment of ${naira(r2(amount - applied))} kept as wallet credit`);
  return { depositBalance: deposit, outstandingDebt: debt, markInvoicePaid, lines };
}
