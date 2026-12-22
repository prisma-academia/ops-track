import { beforeAll, describe, expect, it } from "vitest";
import { seedBillingCatalogue } from "@/lib/billing/catalogue";
import { businessHealth, rate } from "@/lib/platform/business-metrics";
import { asPlatform, makeTenant, prisma, uniq } from "./helpers";

// A fixed clock far from the real one, and before/after deltas, so rows other
// suites leave in the shared database do not move the numbers under test.
const NOW = new Date("2030-06-01T12:00:00Z");
const daysAgo = (d: number) => new Date(NOW.getTime() - d * 86_400_000);
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3_600_000);

let trialVersion = "";
beforeAll(async () => {
  await asPlatform(() => seedBillingCatalogue(prisma));
  trialVersion = (await asPlatform(() => prisma.billingPlanVersion.findFirstOrThrow({ where: { plan: { code: "trial" } } }))).id;
});

async function subscription(data: { status: "TRIALING" | "ACTIVE" | "CANCELLED"; createdAt: Date; trial?: boolean; cancelledAt?: Date }) {
  const t = await makeTenant();
  return asPlatform(() =>
    prisma.billingSubscription.create({
      data: {
        tenantId: t.id,
        planVersionId: trialVersion,
        status: data.status,
        trialEndsAt: data.trial ? new Date(data.createdAt.getTime() + 14 * 86_400_000) : null,
        createdAt: data.createdAt,
        cancelledAt: data.cancelledAt ?? null,
      },
    }),
  );
}

describe("CON-002 business health", () => {
  it("computes trials, conversion, churn, past due and active users", async () => {
    const before = await asPlatform(() => businessHealth(NOW));

    const converted = await subscription({ status: "ACTIVE", createdAt: daysAgo(60), trial: true });
    await asPlatform(() =>
      prisma.billingInvoice.create({ data: { tenantId: converted.tenantId, subscriptionId: converted.id, status: "PAID", totalKobo: BigInt(2_500_000), amountPaidKobo: BigInt(2_500_000) } }),
    );
    await subscription({ status: "TRIALING", createdAt: daysAgo(60), trial: true }); // did not convert
    await subscription({ status: "TRIALING", createdAt: daysAgo(5), trial: true }); // new trial
    await subscription({ status: "CANCELLED", createdAt: daysAgo(200), cancelledAt: daysAgo(10) });
    const overdue = await subscription({ status: "ACTIVE", createdAt: daysAgo(200) });
    await asPlatform(() =>
      prisma.billingInvoice.create({
        data: { tenantId: overdue.tenantId, subscriptionId: overdue.id, status: "OPEN", totalKobo: BigInt(10_000), amountPaidKobo: BigInt(2_500), dueAt: daysAgo(1) },
      }),
    );
    const t = await makeTenant();
    await asPlatform(() =>
      prisma.session.createMany({
        data: [
          { id: uniq("h:a"), userId: uniq("ua"), userType: "TENANT", tenantId: t.id, issuedAt: hoursAgo(30), lastSeenAt: hoursAgo(2), expiresAt: NOW },
          { id: uniq("h:b"), userId: uniq("ub"), userType: "TENANT", tenantId: t.id, issuedAt: daysAgo(3), lastSeenAt: daysAgo(3), expiresAt: NOW },
          { id: uniq("h:c"), userId: uniq("uc"), userType: "TENANT", tenantId: t.id, issuedAt: hoursAgo(6), expiresAt: NOW },
          { id: uniq("h:d"), userId: uniq("ud"), userType: "PLATFORM", issuedAt: hoursAgo(1), expiresAt: NOW },
        ],
      }),
    );

    const after = await asPlatform(() => businessHealth(NOW));
    expect(after.newTrials30d - before.newTrials30d).toBe(1);
    expect(after.conversion.cohort - before.conversion.cohort).toBe(2);
    expect(after.conversion.converted - before.conversion.converted).toBe(1);
    expect(after.churn30d.cancelled - before.churn30d.cancelled).toBe(1);
    expect(after.payingSubscriptions - before.payingSubscriptions).toBe(2);
    expect(after.pastDue.invoices - before.pastDue.invoices).toBe(1);
    expect(BigInt(after.pastDue.kobo) - BigInt(before.pastDue.kobo)).toBe(BigInt(7_500));
    // Tenant users seen today: a (2 h) and c (signed in 6 h ago, not seen since); b only this week.
    expect(after.activeUsers.day - before.activeUsers.day).toBe(2);
    expect(after.activeUsers.week - before.activeUsers.week).toBe(3);
  });

  it("has no rate without a base", () => {
    expect(rate(0, 0)).toBeNull();
    expect(rate(1, 4)).toBe(0.25);
  });
});
