import { describe, expect, it } from "vitest";
import { recordClientPayment } from "@/lib/commercial/client-payments";
import { runWithContext } from "@/lib/db/tenant-context";
import { trialBalance } from "@/lib/ledger/post";
import { asPlatform, makeTenant, prisma, uniq } from "./helpers";

async function setup() {
  const t = await makeTenant("Payments Fuels");
  return asPlatform(async () => {
    const client = await prisma.client.create({ data: { tenantId: t.id, email: `${uniq("c")}@example.com`, companyName: "Zaria Logistics", billingModel: "POSTPAID", outstandingDebt: 300000 } });
    const mk = (n: string, day: number, total: number) =>
      prisma.clientInvoice.create({ data: { tenantId: t.id, clientId: client.id, invoiceNumber: n, periodStart: new Date(0), periodEnd: new Date(0), subtotal: total, totalAmount: total, status: "ISSUED", issuedAt: new Date(Date.UTC(2026, 10, day)) } });
    return { t, client, older: await mk("INV-000001", 1, 100000), newer: await mk("INV-000002", 15, 200000) };
  });
}

const asTenant = <T>(tenantId: string, fn: () => Promise<T>) => runWithContext({ mode: "tenant-admin", tenantId }, fn);
const read = (id: string) => asPlatform(() => prisma.clientInvoice.findUniqueOrThrow({ where: { id }, select: { status: true, amountPaid: true, paymentRef: true } }));
const code = (p: unknown) => Promise.resolve(p).then(() => "ok", (e) => (e as { code: string }).code);

describe("D-06 staff record client payments", () => {
  it("a debt payment settles the oldest invoice and part-pays the next", async () => {
    const { t, client, older, newer } = await setup();
    await asTenant(t.id, () => recordClientPayment({ tenantId: t.id, clientId: client.id, purpose: "DEBT_SETTLEMENT", method: "TRANSFER", amount: 150000, reference: "FT2612230001" }));
    expect(await read(older.id)).toMatchObject({ status: "PAID", paymentRef: "FT2612230001" });
    const n = await read(newer.id);
    expect([n.status, Number(n.amountPaid)]).toEqual(["PART_PAID", 50000]);
  });

  it("paying a chosen invoice settles it first; overpayment becomes wallet credit and posts to the ledger", async () => {
    const { t, client, older, newer } = await setup();
    await asTenant(t.id, () => recordClientPayment({ tenantId: t.id, clientId: client.id, purpose: "INVOICE_PAYMENT", method: "CASH", amount: 350000, invoiceId: newer.id }));
    expect(await read(newer.id)).toMatchObject({ status: "PAID" });
    expect(await read(older.id)).toMatchObject({ status: "PAID" });
    const c = await asPlatform(() => prisma.client.findUniqueOrThrow({ where: { id: client.id }, select: { outstandingDebt: true, depositBalance: true } }));
    expect([Number(c.outstandingDebt), Number(c.depositBalance)]).toEqual([0, 50000]);
    const tb = await asPlatform(() => trialBalance(t.id));
    expect(Object.fromEntries(tb.rows.map((r) => [r.code, Number(r.balance)]))).toMatchObject({ "1100": 350000, "1200": -300000, "2100": 50000 });
  });

  it("refuses the same reference twice, a paid invoice, and another business's client", async () => {
    const { t, client, older } = await setup();
    const pay = () => asTenant(t.id, () => recordClientPayment({ tenantId: t.id, clientId: client.id, purpose: "DEBT_SETTLEMENT", method: "POS", amount: 50000, reference: "POS-77" }));
    expect(await code(pay())).toBe("ok");
    expect(await code(pay())).toBe("payment_already_recorded");
    const o = await read(older.id);
    expect([o.status, Number(o.amountPaid)]).toEqual(["PART_PAID", 50000]);

    await asTenant(t.id, () => recordClientPayment({ tenantId: t.id, clientId: client.id, purpose: "DEBT_SETTLEMENT", method: "CASH", amount: 50000 }));
    expect(await code(asTenant(t.id, () => recordClientPayment({ tenantId: t.id, clientId: client.id, purpose: "INVOICE_PAYMENT", method: "CASH", amount: 10, invoiceId: older.id })))).toBe("invoice_not_payable");

    const other = await makeTenant("Other Fuels");
    expect(await code(asTenant(other.id, () => recordClientPayment({ tenantId: other.id, clientId: client.id, purpose: "DEPOSIT", method: "CASH", amount: 10 })))).toBe("not_found");
  });
});
