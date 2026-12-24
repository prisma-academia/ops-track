import { describe, expect, it } from "vitest";
import { activateVersion, adjustCredit, billingMetrics, createPlanVersion, extendSubscription, retryWebhookEvent } from "@/lib/billing/console";
import { seedBillingCatalogue } from "@/lib/billing/catalogue";
import { creditBalanceKobo } from "@/lib/billing/credit";
import { asPlatform, makeTenant, prisma, uniq } from "./helpers";

const K = (n: number) => BigInt(n);

describe("BIL-014 / BIL-004 console operations", () => {
  it("price versions: a new active version archives the previous one", async () => {
    await asPlatform(() => seedBillingCatalogue(prisma));
    const v1 = await asPlatform(() => createPlanVersion("enterprise", { priceKobo: K(10_000_000), interval: "MONTH", trialDays: 14, entitlements: { stations: 50 }, activate: true }));
    const v2 = await asPlatform(() => createPlanVersion("enterprise", { priceKobo: K(12_000_000), interval: "MONTH", trialDays: 14, entitlements: { stations: 60 }, activate: false }));
    expect(v2.status).toBe("DRAFT");
    await asPlatform(() => activateVersion(v2.id));
    const after = await asPlatform(() => prisma.billingPlanVersion.findMany({ where: { id: { in: [v1.id, v2.id] } } }));
    expect(Object.fromEntries(after.map((v) => [v.id, v.status]))).toEqual({ [v1.id]: "ARCHIVED", [v2.id]: "ACTIVE" });
    await expect(asPlatform(() => createPlanVersion("enterprise", { priceKobo: K(1), interval: "MONTH", trialDays: 14, entitlements: { stations: "x" }, activate: false }))).rejects.toMatchObject({ code: "invalid_entitlements" });
  });

  it("extend reactivates an expired trial; credit adjustments are signed and summed", async () => {
    const t = await makeTenant();
    const now = new Date("2027-06-01T00:00:00Z");
    await asPlatform(async () => {
      const trial = await prisma.billingPlanVersion.findFirstOrThrow({ where: { plan: { code: "trial" } } });
      await prisma.billingSubscription.create({ data: { tenantId: t.id, planVersionId: trial.id, status: "TRIAL_EXPIRED", trialEndsAt: new Date("2027-05-20T00:00:00Z") } });
    });
    const r = await asPlatform(() => extendSubscription(t.id, 7, now));
    expect(r.after.status).toBe("TRIALING");
    expect(r.after.trialEndsAt?.toISOString()).toBe("2027-06-08T00:00:00.000Z");
    await asPlatform(() => adjustCredit(t.id, K(500_000), "Outage goodwill", "staff-1"));
    await asPlatform(() => adjustCredit(t.id, K(-100_000), "Correction", "staff-1"));
    expect(await asPlatform(() => creditBalanceKobo(prisma, t.id))).toBe(K(400_000));
  });

  it("retry processes a stored event once; metrics compute", async () => {
    const e = await asPlatform(() =>
      prisma.webhookEvent.create({
        data: { provider: "yusr", eventId: uniq("evt_"), type: "transaction.paid", payload: { id: "x", type: "transaction.paid", data: { transaction: { id: "txn_none", reference: "not-ours", status: "paid", amount_received: 1, currency: "NGN" } } }, attempts: 1, lastError: "boom" },
      }),
    );
    expect(await asPlatform(() => retryWebhookEvent(e.id))).toBe("ignored_unknown_reference");
    await expect(asPlatform(() => retryWebhookEvent(e.id))).rejects.toMatchObject({ code: "already_processed" });
    const m = await asPlatform(() => billingMetrics());
    expect(typeof m.mrrKobo).toBe("string");
  });
});
