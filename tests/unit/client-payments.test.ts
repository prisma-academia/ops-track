import { describe, expect, it } from "vitest";
import { planWalletEffect } from "@/lib/commercial/client-payments";

describe("D-06 recorded client payments: wallet effects", () => {
  it("a deposit credits the wallet and names the method", () => {
    const p = planWalletEffect({ purpose: "DEPOSIT", amount: 5000, depositBalance: 100, outstandingDebt: 0, method: "TRANSFER" });
    expect(p.depositBalance).toBe(5100);
    expect(p.lines).toHaveLength(1);
    expect(p.lines[0].description).toContain("bank transfer");
  });
  it("a debt settlement reduces debt instead of crediting the wallet", () => {
    const p = planWalletEffect({ purpose: "DEBT_SETTLEMENT", amount: 3000, depositBalance: 0, outstandingDebt: 10000 });
    expect([p.outstandingDebt, p.depositBalance]).toEqual([7000, 0]);
    expect(p.lines.map((l) => l.type)).toEqual(["DEBT_SETTLEMENT"]);
  });
  it("keeps overpayment as wallet credit (never dropped)", () => {
    const p = planWalletEffect({ purpose: "DEBT_SETTLEMENT", amount: 12000, depositBalance: 0, outstandingDebt: 10000 });
    expect([p.outstandingDebt, p.depositBalance]).toEqual([0, 2000]);
    expect(p.lines.map((l) => l.type)).toEqual(["DEBT_SETTLEMENT", "DEPOSIT"]);
  });
  it("a part payment doesn't mark the invoice paid; a full one does", () => {
    const inv = { status: "ISSUED", totalAmount: 1000 };
    expect(planWalletEffect({ purpose: "INVOICE_PAYMENT", amount: 400, depositBalance: 0, outstandingDebt: 1000, invoice: inv }).markInvoicePaid).toBe(false);
    expect(planWalletEffect({ purpose: "INVOICE_PAYMENT", amount: 1000, depositBalance: 0, outstandingDebt: 1000, invoice: inv }).markInvoicePaid).toBe(true);
  });
  it("paying a settled invoice becomes credit", () => {
    const p = planWalletEffect({ purpose: "INVOICE_PAYMENT", amount: 1000, depositBalance: 0, outstandingDebt: 0, invoice: { status: "PAID", totalAmount: 1000 } });
    expect([p.markInvoicePaid, p.depositBalance]).toEqual([false, 1000]);
  });
});
