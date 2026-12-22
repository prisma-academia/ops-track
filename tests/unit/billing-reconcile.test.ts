import { describe, expect, it } from "vitest";
import { attemptStatusFromYusr, reconcileInvoice } from "@/lib/billing/reconcile";

const K = (n: number) => BigInt(n);

describe("BIL-002 invoice reconciliation", () => {
  it("exact payment marks the invoice paid once", () => {
    const r = reconcileInvoice({ status: "OPEN", totalKobo: K(1000), receivedKobo: [K(1000)], creditedKobo: K(0) });
    expect(r).toMatchObject({ status: "PAID", amountPaidKobo: K(1000), creditDeltaKobo: K(0), becamePaid: true });
    const replay = reconcileInvoice({ status: "PAID", totalKobo: K(1000), receivedKobo: [K(1000)], creditedKobo: K(0) });
    expect(replay.becamePaid).toBe(false);
    expect(replay.creditDeltaKobo).toBe(K(0));
  });
  it("underpayment is partial; a top-up completes it", () => {
    expect(reconcileInvoice({ status: "OPEN", totalKobo: K(1000), receivedKobo: [K(400)], creditedKobo: K(0) }).status).toBe("PARTIALLY_PAID");
    expect(reconcileInvoice({ status: "PARTIALLY_PAID", totalKobo: K(1000), receivedKobo: [K(1000)], creditedKobo: K(0) }).status).toBe("PAID");
  });
  it("overpayment becomes credit exactly once", () => {
    const r = reconcileInvoice({ status: "OPEN", totalKobo: K(1000), receivedKobo: [K(1300)], creditedKobo: K(0) });
    expect(r.creditDeltaKobo).toBe(K(300));
    expect(reconcileInvoice({ status: "PAID", totalKobo: K(1000), receivedKobo: [K(1300)], creditedKobo: K(300) }).creditDeltaKobo).toBe(K(0));
  });
  it("a late payment on a second attempt after the invoice was paid is credit", () => {
    const r = reconcileInvoice({ status: "PAID", totalKobo: K(1000), receivedKobo: [K(1000), K(1000)], creditedKobo: K(0) });
    expect(r.creditDeltaKobo).toBe(K(1000));
  });
  it("a reversal of a paid invoice reopens it, claws back credit and asks for review", () => {
    const r = reconcileInvoice({ status: "PAID", totalKobo: K(1000), receivedKobo: [K(0)], creditedKobo: K(0) });
    expect(r).toMatchObject({ status: "OPEN", needsReview: true });
    const r2 = reconcileInvoice({ status: "PAID", totalKobo: K(1000), receivedKobo: [K(1000), K(0)], creditedKobo: K(500) });
    expect(r2.creditDeltaKobo).toBe(K(-500));
  });
  it("money on a void invoice is all credit and flagged", () => {
    const r = reconcileInvoice({ status: "VOID", totalKobo: K(1000), receivedKobo: [K(1000)], creditedKobo: K(0) });
    expect(r).toMatchObject({ status: "VOID", creditDeltaKobo: K(1000), needsReview: true });
  });
  it("maps provider statuses", () => {
    expect(attemptStatusFromYusr("late_payment")).toBe("LATE_PAYMENT");
    expect(attemptStatusFromYusr("something_new")).toBe("PENDING");
  });
});

describe("BIL-009 credit applied + a transfer that still arrives", () => {
  it("the transfer becomes credit; the invoice stays paid", () => {
    const r = reconcileInvoice({ status: "PAID", totalKobo: K(1000), receivedKobo: [K(1000)], creditedKobo: K(0), creditAppliedKobo: K(1000) });
    expect(r).toMatchObject({ status: "PAID", amountPaidKobo: K(1000), creditDeltaKobo: K(1000), becamePaid: false });
  });
});
