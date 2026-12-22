import crypto from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { POST } from "@/app/api/webhooks/yusr/route";
import { asPlatform, makeTenant, prisma, uniq } from "./helpers";

const SECRET = "whsec_test_integration_secret";
const K = (n: number) => BigInt(n);

function signed(body: object, opts: { secret?: string; ts?: number } = {}) {
  const raw = JSON.stringify(body);
  const ts = String(opts.ts ?? Math.floor(Date.now() / 1000));
  const sig = crypto.createHmac("sha256", opts.secret ?? SECRET).update(`${ts}.${raw}`).digest("hex");
  return new Request("https://api.opstrack.test/api/webhooks/yusr", {
    method: "POST",
    headers: { "content-type": "application/json", "x-yusr-timestamp": ts, "x-yusr-signature": `v1=${sig}` },
    body: raw,
  });
}

function event(type: string, txn: { id: string; reference: string; status: string; amount: number; amount_received: number }) {
  return {
    id: uniq("evt_"),
    type,
    created_at: new Date().toISOString(),
    mode: "test",
    data: { transaction: { object: "transaction", currency: "NGN", paid_at: new Date().toISOString(), ...txn } },
  };
}

async function setupInvoice(totalKobo = 1_000_000) {
  const tenant = await makeTenant();
  return asPlatform(async () => {
    const plan = await prisma.billingPlan.create({ data: { code: uniq("plan"), name: "Growth", status: "ACTIVE" } });
    const pv = await prisma.billingPlanVersion.create({
      data: { planId: plan.id, version: 1, priceKobo: K(totalKobo), entitlements: { stations: 3 }, status: "ACTIVE" },
    });
    const periodStart = new Date();
    const periodEnd = new Date(Date.now() + 30 * 86400_000);
    const sub = await prisma.billingSubscription.create({
      data: { tenantId: tenant.id, planVersionId: pv.id, status: "TRIAL_EXPIRED" },
    });
    const invoice = await prisma.billingInvoice.create({
      data: {
        tenantId: tenant.id,
        subscriptionId: sub.id,
        status: "OPEN",
        subtotalKobo: K(totalKobo),
        totalKobo: K(totalKobo),
        periodStart,
        periodEnd,
      },
    });
    const attempt = await prisma.billingPaymentAttempt.create({
      data: { tenantId: tenant.id, invoiceId: invoice.id, reference: `inv_${invoice.id}_1`, amountKobo: K(totalKobo) },
    });
    return { tenant, sub, invoice, attempt, periodEnd };
  });
}

const read = (invoiceId: string, tenantId: string) =>
  asPlatform(async () => ({
    invoice: await prisma.billingInvoice.findUniqueOrThrow({ where: { id: invoiceId } }),
    credit: await prisma.tenantCreditEntry.findMany({ where: { tenantId }, orderBy: { createdAt: "asc" } }),
  }));

beforeAll(() => {
  process.env.YUSR_WEBHOOK_SECRET = SECRET;
  delete process.env.YUSR_SECRET_KEY;
});

describe("BIL-002 Yusr webhook end-to-end (PGlite)", () => {
  it("rejects a bad signature and a stale timestamp", async () => {
    const e = event("transaction.paid", { id: "txn_x", reference: "nope", status: "paid", amount: 1, amount_received: 1 });
    expect((await POST(signed(e, { secret: "wrong" }))).status).toBe(400);
    expect((await POST(signed(e, { ts: Math.floor(Date.now() / 1000) - 3600 }))).status).toBe(400);
  });

  it("acknowledges events for references that are not platform billing", async () => {
    const e = event("transaction.paid", { id: uniq("txn_"), reference: "someone-else-1", status: "paid", amount: 5, amount_received: 5 });
    const res = await POST(signed(e));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ outcome: "ignored_unknown_reference" });
  });

  it("paid → invoice PAID, subscription ACTIVE with the invoice period; replay is a no-op", async () => {
    const { tenant, sub, invoice, attempt, periodEnd } = await setupInvoice();
    const txnId = uniq("txn_");
    const e = event("transaction.paid", { id: txnId, reference: attempt.reference, status: "paid", amount: 1_000_000, amount_received: 1_000_000 });
    const res = await POST(signed(e));
    expect(await res.json()).toMatchObject({ outcome: "processed" });

    const after = await read(invoice.id, tenant.id);
    expect(after.invoice.status).toBe("PAID");
    expect(after.invoice.amountPaidKobo).toBe(K(1_000_000));
    expect(after.credit).toHaveLength(0);
    const s = await asPlatform(() => prisma.billingSubscription.findUniqueOrThrow({ where: { id: sub.id } }));
    expect(s.status).toBe("ACTIVE");
    expect(s.currentPeriodEnd?.toISOString()).toBe(periodEnd.toISOString());
    const a = await asPlatform(() => prisma.billingPaymentAttempt.findUniqueOrThrow({ where: { id: attempt.id } }));
    expect(a).toMatchObject({ status: "PAID", providerTxnId: txnId });

    const replay = await POST(signed(e));
    expect(await replay.json()).toMatchObject({ duplicate: true });
  });

  it("underpaid then top-up → PARTIALLY_PAID then PAID; overpay excess credited exactly once", async () => {
    const { tenant, invoice, attempt } = await setupInvoice();
    const txnId = uniq("txn_");
    const base = { id: txnId, reference: attempt.reference, amount: 1_000_000 };

    await POST(signed(event("transaction.underpaid", { ...base, status: "underpaid", amount_received: 400_000 })));
    let r = await read(invoice.id, tenant.id);
    expect(r.invoice.status).toBe("PARTIALLY_PAID");
    expect(r.invoice.amountPaidKobo).toBe(K(400_000));

    await POST(signed(event("transaction.overpaid", { ...base, status: "overpaid", amount_received: 1_250_000 })));
    r = await read(invoice.id, tenant.id);
    expect(r.invoice.status).toBe("PAID");
    expect(r.credit.map((c) => [c.type, c.amountKobo])).toEqual([["OVERPAYMENT", K(250_000)]]);

    // A redelivery under a NEW event id with the same totals must not double-credit.
    await POST(signed(event("transaction.overpaid", { ...base, status: "overpaid", amount_received: 1_250_000 })));
    r = await read(invoice.id, tenant.id);
    expect(r.credit).toHaveLength(1);
  });

  it("reversal reopens the invoice and claws back credit", async () => {
    const { tenant, invoice, attempt } = await setupInvoice();
    const base = { id: uniq("txn_"), reference: attempt.reference, amount: 1_000_000 };
    await POST(signed(event("transaction.overpaid", { ...base, status: "overpaid", amount_received: 1_100_000 })));
    await POST(signed(event("transaction.reversed", { ...base, status: "reversed", amount_received: 1_100_000 })));
    const r = await read(invoice.id, tenant.id);
    expect(r.invoice.status).toBe("OPEN");
    expect(r.invoice.amountPaidKobo).toBe(K(0));
    const net = r.credit.reduce((a, c) => a + c.amountKobo, K(0));
    expect(net).toBe(K(0));
  });
});
