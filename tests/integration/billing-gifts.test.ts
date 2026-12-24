import { describe, expect, it } from "vitest";
import { addMonths, giftPlan, grantTrial } from "@/lib/billing/console";
import { SEED_PLANS, seedBillingCatalogue } from "@/lib/billing/catalogue";
import { clearBillingPolicyCache, getBillingPolicy, setBillingPolicy } from "@/lib/billing/policy";
import { asPlatform, makeTenant, prisma } from "./helpers";

const NOW = new Date("2027-01-31T09:00:00Z");

describe("Console-controlled trials, gifts and rules", () => {
  it("seeds a published catalogue with realistic prices, idempotently", async () => {
    await asPlatform(() => seedBillingCatalogue(prisma));
    const again = await asPlatform(() => seedBillingCatalogue(prisma));
    expect(again.versionsCreated).toBe(0);
    const starter = await asPlatform(() => prisma.billingPlan.findUniqueOrThrow({ where: { code: "starter" }, include: { versions: true } }));
    expect(starter.status).toBe("ACTIVE");
    expect(starter.versions.some((v) => v.status === "ACTIVE" && v.priceKobo > BigInt(0))).toBe(true);
    const paid = SEED_PLANS.filter((p) => !p.system);
    expect(paid.every((p) => p.priceKobo >= 1_000_000)).toBe(true); // at least ₦10,000
    const addons = await asPlatform(() => prisma.billingAddon.findMany());
    expect(addons.filter((a) => a.status === "ACTIVE" && a.unitPriceKobo > BigInt(0)).length).toBeGreaterThanOrEqual(5);
  });

  it("gifts months on a plan with no invoice, and stacks a second gift on the same plan", async () => {
    await asPlatform(() => seedBillingCatalogue(prisma));
    const t = await makeTenant();
    const g1 = await asPlatform(() => giftPlan(t.id, "growth", 3, NOW));
    expect(g1.after).toMatchObject({ status: "ACTIVE", plan: "growth" });
    expect(g1.after.currentPeriodEnd?.toISOString()).toBe("2027-04-30T09:00:00.000Z"); // 31 Jan + 3 months, clamped
    const g2 = await asPlatform(() => giftPlan(t.id, "growth", 1, NOW));
    expect(g2.after.currentPeriodEnd?.toISOString()).toBe("2027-05-30T09:00:00.000Z");
    expect(await asPlatform(() => prisma.billingInvoice.count({ where: { tenantId: t.id } }))).toBe(0);
    await expect(asPlatform(() => giftPlan(t.id, "trial", 1, NOW))).rejects.toMatchObject({ code: "plan_not_available" });
    await expect(asPlatform(() => giftPlan(t.id, "growth", 0, NOW))).rejects.toMatchObject({ code: "invalid_months" });
  });

  it("grants a fresh trial to a lapsed workspace but never to a paying one", async () => {
    await asPlatform(() => seedBillingCatalogue(prisma));
    const lapsed = await makeTenant();
    const trial = await asPlatform(() => prisma.billingPlanVersion.findFirstOrThrow({ where: { plan: { code: "trial" }, status: "ACTIVE" } }));
    await asPlatform(() => prisma.billingSubscription.create({ data: { tenantId: lapsed.id, planVersionId: trial.id, status: "TRIAL_EXPIRED", trialEndsAt: new Date("2026-12-01") } }));
    const r = await asPlatform(() => grantTrial(lapsed.id, 10, NOW));
    expect(r.after).toEqual({ status: "TRIALING", trialEndsAt: new Date("2027-02-10T09:00:00Z") });
    const tenant = await asPlatform(() => prisma.tenant.findUniqueOrThrow({ where: { id: lapsed.id } }));
    expect(tenant.trialEndsAt?.toISOString()).toBe("2027-02-10T09:00:00.000Z");

    const fresh = await makeTenant();
    expect((await asPlatform(() => grantTrial(fresh.id, 14, NOW))).before).toBeNull();

    const paying = await makeTenant();
    await asPlatform(() => giftPlan(paying.id, "starter", 1, NOW));
    await expect(asPlatform(() => grantTrial(paying.id, 14, NOW))).rejects.toMatchObject({ code: "already_paying" });
  });

  it("billing rules come from the console, with env values as defaults", async () => {
    clearBillingPolicyCache();
    const before = await asPlatform(() => getBillingPolicy(0));
    expect(before.trialDays).toBe(14);
    const { after } = await asPlatform(() => setBillingPolicy({ trialDays: 21, graceDays: 10 }, "staff-1"));
    expect(after).toMatchObject({ trialDays: 21, graceDays: 10, captureGraceHours: before.captureGraceHours });
    expect((await asPlatform(() => getBillingPolicy())).trialDays).toBe(21);
    await expect(asPlatform(() => setBillingPolicy({ trialDays: 500 }, "staff-1"))).rejects.toBeTruthy();
    await asPlatform(() => setBillingPolicy({ trialDays: before.trialDays, graceDays: before.graceDays }, "staff-1"));
  });

  it("adds months by calendar, clamping short months", () => {
    expect(addMonths(new Date("2027-01-31T00:00:00Z"), 1).toISOString()).toBe("2027-02-28T00:00:00.000Z");
    expect(addMonths(new Date("2027-03-15T00:00:00Z"), 12).toISOString()).toBe("2028-03-15T00:00:00.000Z");
  });
});
