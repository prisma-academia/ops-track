import crypto from "node:crypto";
import { describe, expect, it } from "vitest";
import { planWalletEffect, verifyPaystackSignature } from "@/lib/payments/paystack-webhook";

describe("SEC-009 Paystack signature", () => {
  const secret = "sk_test_x";
  const body = '{"event":"charge.success"}';
  const sig = crypto.createHmac("sha512", secret).update(body).digest("hex");
  it("accepts a valid signature", () => expect(verifyPaystackSignature(body, sig, secret)).toBe(true));
  it("rejects a tampered body", () => expect(verifyPaystackSignature(body + " ", sig, secret)).toBe(false));
  it("rejects missing secret or signature", () => {
    expect(verifyPaystackSignature(body, null, secret)).toBe(false);
    expect(verifyPaystackSignature(body, sig, "")).toBe(false);
    expect(verifyPaystackSignature(body, "abc", secret)).toBe(false);
  });
});

describe("SEC-009 wallet effects", () => {
  it("deposit credits the wallet", () => {
    const p = planWalletEffect({ purpose: "CLIENT_DEPOSIT", amount: 5000, depositBalance: 100, outstandingDebt: 0 });
    expect(p.depositBalance).toBe(5100);
    expect(p.lines).toHaveLength(1);
  });
  it("settle-debt reduces debt instead of crediting the wallet", () => {
    const p = planWalletEffect({ purpose: "DEBT_SETTLEMENT", amount: 3000, depositBalance: 0, outstandingDebt: 10000 });
    expect(p.outstandingDebt).toBe(7000);
    expect(p.depositBalance).toBe(0);
    expect(p.lines.map((l) => l.type)).toEqual(["DEBT_SETTLEMENT"]);
  });
  it("keeps overpayment as wallet credit (never dropped)", () => {
    const p = planWalletEffect({ purpose: "DEBT_SETTLEMENT", amount: 12000, depositBalance: 0, outstandingDebt: 10000 });
    expect(p.outstandingDebt).toBe(0);
    expect(p.depositBalance).toBe(2000);
    expect(p.lines.map((l) => l.type)).toEqual(["DEBT_SETTLEMENT", "PAYSTACK_DEPOSIT"]);
  });
  it("partial invoice payment does not mark the invoice paid", () => {
    const p = planWalletEffect({ purpose: "INVOICE_PAYMENT", amount: 400, depositBalance: 0, outstandingDebt: 1000, invoice: { status: "UNPAID", totalAmount: 1000 } });
    expect(p.markInvoicePaid).toBe(false);
    expect(p.outstandingDebt).toBe(600);
  });
  it("full invoice payment marks it paid", () => {
    const p = planWalletEffect({ purpose: "INVOICE_PAYMENT", amount: 1000, depositBalance: 0, outstandingDebt: 1000, invoice: { status: "UNPAID", totalAmount: 1000 } });
    expect(p.markInvoicePaid).toBe(true);
  });
  it("paying an already-paid invoice becomes credit, not a second debt reduction of a different invoice", () => {
    const p = planWalletEffect({ purpose: "INVOICE_PAYMENT", amount: 1000, depositBalance: 0, outstandingDebt: 0, invoice: { status: "PAID", totalAmount: 1000 } });
    expect(p.markInvoicePaid).toBe(false);
    expect(p.depositBalance).toBe(1000);
  });
});
