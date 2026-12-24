import { describe, expect, it } from "vitest";
import { allocatePayment } from "@/lib/payments/allocation";

const inv = (id: string, day: number, total: number, paid = 0) => ({ id, issuedAt: new Date(Date.UTC(2026, 10, day)), createdAt: new Date(0), total, paid });

describe("FIN-002 payment allocation", () => {
  it("pays the oldest first and part-pays the next", () => {
    expect(allocatePayment(150, [inv("b", 10, 100), inv("a", 1, 100)])).toEqual({
      allocations: [{ invoiceId: "a", amount: 100, settles: true }, { invoiceId: "b", amount: 50, settles: false }],
      remainder: 0,
    });
  });

  it("settles a chosen invoice first and counts what is already paid", () => {
    const r = allocatePayment(80, [inv("old", 1, 100), inv("pick", 5, 100, 30)], "pick");
    expect(r.allocations).toEqual([{ invoiceId: "pick", amount: 70, settles: true }, { invoiceId: "old", amount: 10, settles: false }]);
  });

  it("returns the overpayment, without rounding drift", () => {
    expect(allocatePayment(0.3, [inv("a", 1, 0.1), inv("b", 2, 0.1)])).toEqual({
      allocations: [{ invoiceId: "a", amount: 0.1, settles: true }, { invoiceId: "b", amount: 0.1, settles: true }],
      remainder: 0.1,
    });
    expect(allocatePayment(50, []).remainder).toBe(50);
  });
});
