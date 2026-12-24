/**
 * BIL-003/BIL-004 bootstrap: seed the billing catalogue and create a
 * BillingSubscription for every tenant that has none.
 *   npm run billing:backfill            # dry run (default): prints the plan
 *   npm run billing:backfill -- --apply # writes
 * Safe to re-run: tenants that already have a subscription are skipped.
 */
import { PrismaPg } from "@prisma/adapter-pg";
import "dotenv/config";
import { PrismaClient } from "../lib/generated/prisma/client";
import { seedBillingCatalogue } from "../lib/billing/catalogue";
import { planBackfill } from "../lib/billing/backfill";

const apply = process.argv.includes("--apply");
const url = process.env.MIGRATE_DATABASE_URL ?? process.env.DIRECT_DATABASE_URL ?? process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is not set");
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });

async function main() {
  const now = new Date();
  const graceDays = Number(process.env.BILLING_GRACE_DAYS ?? 7);
  if (apply) console.log("catalogue:", await seedBillingCatalogue(prisma));
  const versions = await prisma.billingPlanVersion.findMany({
    where: { plan: { code: { in: ["trial", "legacy"] } }, status: "ACTIVE" },
    include: { plan: { select: { code: true } } },
    orderBy: { version: "desc" },
  });
  const versionFor = (code: string) => versions.find((v) => v.plan.code === code)?.id;

  const tenants = await prisma.tenant.findMany({
    where: { billingSubscription: null },
    select: {
      id: true,
      slug: true,
      status: true,
      trialEndsAt: true,
      subscriptions: { select: { id: true, status: true, startDate: true, endDate: true } },
    },
  });
  const tally: Record<string, number> = {};
  for (const t of tenants) {
    const p = planBackfill({ tenantStatus: t.status, trialEndsAt: t.trialEndsAt, legacy: t.subscriptions }, now, graceDays);
    tally[p.rule] = (tally[p.rule] ?? 0) + 1;
    console.log(`${apply ? "create" : "would create"} ${t.slug.padEnd(24)} ${p.status.padEnd(14)} ${p.planCode.padEnd(7)} ${p.rule}`);
    if (!apply) continue;
    const planVersionId = versionFor(p.planCode);
    if (!planVersionId) throw new Error(`No ACTIVE version for system plan "${p.planCode}". Run with --apply once to seed.`);
    const { planCode: _planCode, rule: _rule, ...data } = p;
    void _planCode;
    void _rule;
    await prisma.billingSubscription.create({ data: { tenantId: t.id, planVersionId, ...data } });
  }
  console.log(`\n${tenants.length} tenant(s) without a subscription.`, tally, apply ? "Applied." : "Dry run: pass --apply to write.");
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
