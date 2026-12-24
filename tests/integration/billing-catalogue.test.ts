import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { seedBillingCatalogue } from "@/lib/billing/catalogue";
import { assertWithinPlanLimit } from "@/lib/billing/limits";
import { runWithContext } from "@/lib/db/tenant-context";
import { asPlatform, makeTenant, prisma } from "./helpers";

beforeAll(() => {
  process.env.BILLING_SELF_SERVE = "true";
});
afterAll(() => {
  delete process.env.BILLING_SELF_SERVE;
});

describe("BIL-004/005 catalogue seed and plan limits", () => {
  it("seeds idempotently and never edits prices", async () => {
    // Order-independent: another file may have seeded already.
    await asPlatform(() => seedBillingCatalogue(prisma));
    const second = await asPlatform(() => seedBillingCatalogue(prisma));
    expect(second.versionsCreated).toBe(0);
    const codes = await asPlatform(() => prisma.billingPlan.findMany({ select: { code: true } }));
    expect(codes.map((c) => c.code)).toEqual(expect.arrayContaining(["trial", "legacy", "starter", "growth", "enterprise"]));
  });

  it("blocks creating past the plan limit with 402 plan_limit_reached", async () => {
    const t = await makeTenant();
    const starter = await asPlatform(() =>
      prisma.billingPlanVersion.findFirstOrThrow({ where: { plan: { code: "starter" } } }),
    );
    await asPlatform(() => prisma.billingSubscription.create({ data: { tenantId: t.id, planVersionId: starter.id, status: "ACTIVE" } }));
    const ctx = { mode: "tenant-admin" as const, tenantId: t.id };
    await expect(runWithContext(ctx, () => assertWithinPlanLimit(t.id, "stations"))).resolves.toBeUndefined();
    await runWithContext(ctx, async () => {
      const org = await prisma.organization.create({ data: { tenantId: t.id, name: "HQ", slug: "hq" } });
      await prisma.station.create({ data: { tenantId: t.id, organizationId: org.id, name: "Kano 1", code: "KN-001" } });
    });
    await expect(runWithContext(ctx, () => assertWithinPlanLimit(t.id, "stations"))).rejects.toMatchObject({
      status: 402,
      code: "plan_limit_reached",
    });
  });
});

describe("SS-002 provisioning at workspace creation", () => {
  it("self-serve signup → TRIALING for BILLING_TRIAL_DAYS; staff without trial → grandfathered legacy", async () => {
    const { provisionSubscription } = await import("@/lib/billing/provision");
    await asPlatform(() => seedBillingCatalogue(prisma));
    const a = await makeTenant();
    const b = await makeTenant();
    const now = new Date("2027-05-01T00:00:00Z");
    await runWithContext({ mode: "tenant-admin", tenantId: a.id }, () =>
      prisma.$transaction((tx) => provisionSubscription(tx, a.id, { trialEndsAt: null, source: "self_serve" }, now)),
    );
    await runWithContext({ mode: "tenant-admin", tenantId: b.id }, () =>
      prisma.$transaction((tx) => provisionSubscription(tx, b.id, { trialEndsAt: null, source: "staff" }, now)),
    );
    const [sa, sb] = await asPlatform(() =>
      Promise.all([
        prisma.billingSubscription.findUniqueOrThrow({ where: { tenantId: a.id } }),
        prisma.billingSubscription.findUniqueOrThrow({ where: { tenantId: b.id }, include: { planVersion: { include: { plan: true } } } }),
      ]),
    );
    expect(sa.status).toBe("TRIALING");
    expect(sa.trialEndsAt?.toISOString()).toBe("2027-05-15T00:00:00.000Z");
    expect(sb.status).toBe("ACTIVE");
    expect(sb.planVersion.plan.code).toBe("legacy");
  });
});
