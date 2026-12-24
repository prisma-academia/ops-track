import crypto from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/email/send", () => ({ sendEmail: vi.fn(async () => undefined) }));

import { sendEmail } from "@/lib/email/send";
import { runOutbox } from "@/lib/outbox/run";
import { POST as yusrWebhook } from "@/app/api/webhooks/yusr/route";
import { seedBillingCatalogue } from "@/lib/billing/catalogue";
import { subscribe } from "@/lib/billing/subscribe";
import { startInvoicePayment } from "@/lib/billing/checkout";
import { runBillingCycle } from "@/lib/billing/jobs";
import { tenantAccess, invalidateTenantAccess } from "@/lib/billing/access";
import { runWithContext } from "@/lib/db/tenant-context";
import { asPlatform, makeTenant, prisma, uniq } from "./helpers";
import { fakeYusr } from "./fake-yusr";

const SECRET = "whsec_lifecycle";
const K = (n: number) => BigInt(n);
const yusr = fakeYusr();

async function pay(reference: string, amountReceived: number) {
  const txnId = yusr.byRef.get(reference)!;
  const t = yusr.txns.get(txnId)!;
  const status = amountReceived >= t.amount ? "paid" : "underpaid";
  const body = JSON.stringify({
    id: uniq("evt_"),
    type: `transaction.${status}`,
    created_at: new Date().toISOString(),
    mode: "test",
    data: { transaction: { ...t, status, amount_received: amountReceived, paid_at: new Date().toISOString() } },
  });
  const ts = String(Math.floor(Date.now() / 1000));
  const sig = crypto.createHmac("sha256", SECRET).update(`${ts}.${body}`).digest("hex");
  const res = await yusrWebhook(
    new Request("https://api.opstrack.test/api/webhooks/yusr", {
      method: "POST",
      headers: { "x-yusr-timestamp": ts, "x-yusr-signature": `v1=${sig}` },
      body,
    }),
  );
  expect(res.status).toBe(200);
}

let tenantId = "";
const T0 = new Date("2027-01-01T08:00:00Z");
const at = (iso: string) => new Date(iso);
const sub = () => asPlatform(() => prisma.billingSubscription.findUniqueOrThrow({ where: { tenantId }, include: { planVersion: { include: { plan: true } } } }));
// Same as the billing cron: run the cycle, then deliver the notices it queued (ARCH-005).
const cycle = async (now: Date) => {
  const report = await asPlatform(() => runBillingCycle(now, { yusr: yusr.client }));
  await runOutbox();
  return report;
};

beforeAll(async () => {
  process.env.BILLING_SELF_SERVE = "true";
  process.env.YUSR_WEBHOOK_SECRET = SECRET;
  delete process.env.YUSR_SECRET_KEY;
  await asPlatform(async () => {
    await seedBillingCatalogue(prisma);
    // Owner sets real prices (D-04): publish Growth at ₦25,000/month.
    const growth = await prisma.billingPlan.update({ where: { code: "growth" }, data: { status: "ACTIVE" } });
    const exists = await prisma.billingPlanVersion.findFirst({ where: { planId: growth.id, version: 2 } });
    if (!exists) {
      await prisma.billingPlanVersion.create({
        data: { planId: growth.id, version: 2, priceKobo: K(2_500_000), entitlements: { stations: 5, users: 25 }, status: "ACTIVE" },
      });
    }
  });
  const t = await makeTenant("Lifecycle Fuels");
  tenantId = t.id;
  await asPlatform(async () => {
    const trial = await prisma.billingPlanVersion.findFirstOrThrow({ where: { plan: { code: "trial" } } });
    await prisma.tenantUser.create({ data: { tenantId, email: `owner-${t.slug}@example.test`, passwordHash: "x", isOwner: true, firstName: "Ada" } as never });
    await prisma.billingSubscription.create({
      data: { tenantId, planVersionId: trial.id, status: "TRIALING", trialEndsAt: at("2027-01-15T08:00:00Z") },
    });
  });
});
afterAll(() => {
  delete process.env.BILLING_SELF_SERVE;
});

describe("BIL-007/008/009/012 self-serve lifecycle (fake clock, fake Yusr)", () => {
  let firstInvoice = "";

  it("trial → choose Growth → invoice starts when the trial ends (₦25,000 + 7.5 % VAT)", async () => {
    const r = await runWithContext({ mode: "tenant-admin", tenantId }, () => subscribe(tenantId, "growth", [], at("2027-01-04T08:00:00Z")));
    expect(r.action).toBe("invoice");
    firstInvoice = (r as { invoiceId: string }).invoiceId;
    const inv = await asPlatform(() => prisma.billingInvoice.findUniqueOrThrow({ where: { id: firstInvoice }, include: { lines: true } }));
    expect(inv).toMatchObject({ status: "OPEN", totalKobo: K(2_687_500), vatKobo: K(187_500), kind: "SUBSCRIPTION" });
    expect(inv.number).toMatch(/^OT-2027-\d{6}$/);
    expect(inv.periodStart?.toISOString()).toBe("2027-01-15T08:00:00.000Z");
    // Not paid yet: still on the trial plan.
    expect((await sub()).planVersion.plan.code).toBe("trial");
  });

  it("checkout returns transfer details; the same attempt is reused on a second click", async () => {
    const payer = { name: "Ada", email: "ada@example.test" };
    const a = await runWithContext({ mode: "tenant-admin", tenantId }, () => startInvoicePayment(firstInvoice, payer, { yusr: yusr.client }));
    const b = await runWithContext({ mode: "tenant-admin", tenantId }, () => startInvoicePayment(firstInvoice, payer, { yusr: yusr.client }));
    expect(a.transfer?.accountNumber).toBe("9912345678");
    expect(a.reference).toBe(`inv_${firstInvoice}_1`);
    expect(b.attemptId).toBe(a.attemptId);
  });

  it("webhook paid → ACTIVE on Growth for the invoice period", async () => {
    await pay(`inv_${firstInvoice}_1`, 2_687_500);
    const s = await sub();
    expect(s.status).toBe("ACTIVE");
    expect(s.planVersion.plan.code).toBe("growth");
    expect(s.currentPeriodEnd?.toISOString()).toBe("2027-02-15T08:00:00.000Z");
    // Receipt queued with the payment, sent once by the relay.
    const ev = await asPlatform(() => prisma.outboxEvent.findUnique({ where: { dedupeKey: `billing:payment_received:${firstInvoice}` } }));
    expect(ev?.status).toBe("PENDING");
    vi.mocked(sendEmail).mockClear();
    await runOutbox();
    await runOutbox();
    const receipts = vi.mocked(sendEmail).mock.calls.filter(([m]) => m.subject.startsWith("Payment received"));
    expect(receipts.length).toBe(1);
  });

  it("T-6: renewal issued and a 72 h transfer opened; owner emailed", async () => {
    vi.mocked(sendEmail).mockClear();
    const r = await cycle(at("2027-02-09T08:00:00Z"));
    expect(r).toMatchObject({ renewalsIssued: 1, paymentsOpened: 1, errors: 0 });
    expect(vi.mocked(sendEmail).mock.calls.some(([m]) => m.subject.includes("invoice"))).toBe(true);
    // Re-running the same day is a no-op.
    expect((await cycle(at("2027-02-09T09:00:00Z"))).renewalsIssued).toBe(0);
  });

  it("credit arrives before the period ends → renewal auto-settled from credit at period end", async () => {
    await asPlatform(() =>
      prisma.tenantCreditEntry.create({ data: { tenantId, type: "TOPUP", amountKobo: K(3_000_000), reference: "topup:test:1" } }),
    );
    const r = await cycle(at("2027-02-15T08:00:01Z"));
    expect(r.settledFromCredit).toBe(1);
    const s = await sub();
    expect(s.status).toBe("ACTIVE");
    expect(s.currentPeriodEnd?.toISOString()).toBe("2027-03-15T08:00:00.000Z");
  });

  it("unpaid renewal → PAST_DUE (full access) → SUSPENDED (read-only, capture grace)", async () => {
    await cycle(at("2027-03-09T08:00:00Z")); // renewal issued; ₦3,125 credit left is not enough
    let r = await cycle(at("2027-03-15T08:00:01Z"));
    expect(r.transitions).toEqual({ "ACTIVE->PAST_DUE": 1 });
    invalidateTenantAccess(tenantId);
    expect((await asPlatform(() => tenantAccess(tenantId, at("2027-03-16T00:00:00Z"))))?.access).toBe("full");
    r = await cycle(at("2027-03-22T08:00:01Z"));
    expect(r.transitions).toEqual({ "PAST_DUE->SUSPENDED": 1 });
    invalidateTenantAccess(tenantId);
    const access = await asPlatform(() => tenantAccess(tenantId, at("2027-03-22T09:00:00Z")));
    expect(access?.access).toBe("read_only");
    expect(access?.captureUntil?.toISOString()).toBe("2027-03-24T08:00:00.000Z");
  });

  it("paying the open renewal reactivates immediately", async () => {
    const renewal = await asPlatform(() =>
      prisma.billingInvoice.findFirstOrThrow({ where: { tenantId, kind: "RENEWAL", status: "OPEN" }, include: { attempts: { orderBy: { attempt: "desc" }, take: 1 } } }),
    );
    await pay(renewal.attempts[0].reference, Number(renewal.totalKobo));
    const s = await sub();
    expect(s.status).toBe("ACTIVE");
    expect(s.currentPeriodEnd?.toISOString()).toBe("2027-04-15T08:00:00.000Z");
    invalidateTenantAccess(tenantId);
    expect((await asPlatform(() => tenantAccess(tenantId)))?.access).toBe("full");
  });
});
