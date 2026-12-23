import crypto from "node:crypto";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/env", async (orig) => {
  const m = await orig<typeof import("@/lib/env")>();
  return { ...m, env: { ...m.env, PAYSTACK_SECRET_KEY: "sk_test_fin002" } };
});

import { POST as webhook } from "@/app/api/webhooks/paystack/route";
import { trialBalance } from "@/lib/ledger/post";
import { asPlatform, makeTenant, prisma, uniq } from "./helpers";

function charge(body: { tenantId: string; clientId: string; purpose: string; amount: number; invoiceId?: string; currency?: string }) {
  const raw = JSON.stringify({
    event: "charge.success",
    data: { status: "success", reference: uniq("ref-"), amount: Math.round(body.amount * 100), currency: body.currency ?? "NGN", metadata: { purpose: body.purpose, clientId: body.clientId, tenantId: body.tenantId, invoiceId: body.invoiceId } },
  });
  const sig = crypto.createHmac("sha512", "sk_test_fin002").update(raw).digest("hex");
  return webhook(new Request("http://opstrack.test/api/webhooks/paystack", { method: "POST", body: raw, headers: { "x-paystack-signature": sig } }));
}

async function setup() {
  const t = await makeTenant("Payments Fuels");
  return asPlatform(async () => {
    const client = await prisma.client.create({ data: { tenantId: t.id, email: `${uniq("c")}@example.com`, companyName: "Zaria Logistics", billingModel: "POSTPAID", outstandingDebt: 300000 } });
    const mk = (n: string, day: number, total: number) =>
      prisma.clientInvoice.create({ data: { tenantId: t.id, clientId: client.id, invoiceNumber: n, periodStart: new Date(0), periodEnd: new Date(0), subtotal: total, totalAmount: total, status: "ISSUED", issuedAt: new Date(Date.UTC(2026, 10, day)) } });
    return { t, client, older: await mk("INV-000001", 1, 100000), newer: await mk("INV-000002", 15, 200000) };
  });
}

const read = (id: string) => asPlatform(() => prisma.clientInvoice.findUniqueOrThrow({ where: { id }, select: { status: true, amountPaid: true } }));

describe("FIN-002 payments and allocation", () => {
  it("a debt payment settles the oldest invoice and part-pays the next", async () => {
    const { t, client, older, newer } = await setup();
    expect((await charge({ tenantId: t.id, clientId: client.id, purpose: "DEBT_SETTLEMENT", amount: 150000 })).status).toBe(200);
    expect(await read(older.id)).toMatchObject({ status: "PAID" });
    const n = await read(newer.id);
    expect([n.status, Number(n.amountPaid)]).toEqual(["PART_PAID", 50000]);
    const allocs = await asPlatform(() => prisma.clientInvoicePayment.findMany({ where: { tenantId: t.id }, select: { invoiceId: true, amount: true } }));
    expect(allocs.map((a) => Number(a.amount)).sort()).toEqual([100000, 50000].sort());
  });

  it("paying a chosen invoice settles it first; the overpayment becomes wallet credit", async () => {
    const { t, client, older, newer } = await setup();
    await charge({ tenantId: t.id, clientId: client.id, purpose: "INVOICE_PAYMENT", amount: 350000, invoiceId: newer.id });
    expect(await read(newer.id)).toMatchObject({ status: "PAID" });
    expect(await read(older.id)).toMatchObject({ status: "PAID" });
    const c = await asPlatform(() => prisma.client.findUniqueOrThrow({ where: { id: client.id }, select: { outstandingDebt: true, depositBalance: true } }));
    expect([Number(c.outstandingDebt), Number(c.depositBalance)]).toEqual([0, 50000]);
    // DM-003: ₦300,000 settles receivables, ₦50,000 is wallet credit owed in fuel.
    const tb = await asPlatform(() => trialBalance(t.id));
    expect(Object.fromEntries(tb.rows.map((r) => [r.code, Number(r.balance)]))).toMatchObject({ "1100": 350000, "1200": -300000, "2100": 50000 });
  });

  it("ignores other currencies and doesn't apply a delivery twice", async () => {
    const { t, client, older } = await setup();
    await charge({ tenantId: t.id, clientId: client.id, purpose: "DEBT_SETTLEMENT", amount: 100000, currency: "USD" });
    expect(await read(older.id)).toMatchObject({ status: "ISSUED" });
    const raw = JSON.stringify({ event: "charge.success", data: { status: "success", reference: "dup-1", amount: 5000000, currency: "NGN", metadata: { purpose: "DEBT_SETTLEMENT", clientId: client.id, tenantId: t.id } } });
    const sig = crypto.createHmac("sha512", "sk_test_fin002").update(raw).digest("hex");
    const send = () => webhook(new Request("http://opstrack.test/x", { method: "POST", body: raw, headers: { "x-paystack-signature": sig } }));
    await send();
    await send();
    const o = await read(older.id);
    expect([o.status, Number(o.amountPaid)]).toEqual(["PART_PAID", 50000]);
  });
});
