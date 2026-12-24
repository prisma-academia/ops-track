import type { Entitlements } from "./entitlements";

/**
 * BIL-004: starting catalogue with realistic Nigerian prices (Dec 2026,
 * monthly, naira, excluding 7.5% VAT). Prices are managed in the console
 * (Billing → Plans & prices): staff publish new versions, withdraw plans and
 * reprice add-ons there; this seed only provides a sensible first catalogue.
 * `trial` and `legacy` are system plans (never offered for sale).
 */
const NGN = (naira: number) => naira * 100;
type SeedPlan = {
  code: string;
  name: string;
  description: string;
  sortOrder: number;
  system?: boolean;
  priceKobo: number;
  interval: "MONTH" | "YEAR";
  trialDays: number;
  entitlements: Partial<Entitlements>;
};

export const SEED_PLANS: SeedPlan[] = [
  {
    code: "trial",
    name: "Free trial",
    description: "System plan for workspaces in their trial.",
    sortOrder: 0,
    system: true,
    priceKobo: 0,
    interval: "MONTH",
    trialDays: 14,
    entitlements: { stations: 3, trucks: 10, users: 15, clients: 50, aiCredits: 200, modules: ["STATION", "FLEET"], features: { clientPortal: true, ai: true } },
  },
  {
    code: "starter",
    name: "Starter",
    description: "One filling station: sales, dips, stock, expenses and daily reports.",
    sortOrder: 10,
    priceKobo: NGN(25_000),
    interval: "MONTH",
    trialDays: 14,
    entitlements: { stations: 1, trucks: 0, users: 5, clients: 20, aiCredits: 100, modules: ["STATION"], features: { clientPortal: false, ai: true } },
  },
  {
    code: "fleet",
    name: "Fleet",
    description: "Haulage and distribution: trucks, trips, deliveries, receivables.",
    sortOrder: 15,
    priceKobo: NGN(45_000),
    interval: "MONTH",
    trialDays: 14,
    entitlements: { stations: 0, trucks: 10, users: 10, clients: 50, aiCredits: 300, modules: ["FLEET"], features: { clientPortal: true, ai: true } },
  },
  {
    code: "growth",
    name: "Growth",
    description: "Up to 5 stations and a 10-truck fleet, with the client portal.",
    sortOrder: 20,
    priceKobo: NGN(95_000),
    interval: "MONTH",
    trialDays: 14,
    entitlements: { stations: 5, trucks: 10, users: 25, clients: 200, aiCredits: 1000, modules: ["STATION", "FLEET"], features: { clientPortal: true, ai: true } },
  },
  {
    code: "enterprise",
    name: "Enterprise",
    description: "Large networks: up to 50 stations and 200 trucks, priority support.",
    sortOrder: 30,
    priceKobo: NGN(350_000),
    interval: "MONTH",
    trialDays: 14,
    entitlements: { stations: 50, trucks: 200, users: 500, clients: null, aiCredits: 10000, modules: ["STATION", "FLEET"], features: { clientPortal: true, ai: true } },
  },
  {
    code: "legacy",
    name: "Legacy agreement",
    description: "System plan for workspaces migrated from manually recorded deals.",
    sortOrder: 99,
    system: true,
    priceKobo: 0,
    interval: "YEAR",
    trialDays: 0,
    entitlements: { modules: ["STATION", "FLEET"] },
  },
];

export const SEED_ADDONS = [
  { code: "extra-station", name: "Extra station", entitlementKey: "stations", unitPriceKobo: NGN(15_000) },
  { code: "extra-truck", name: "Extra truck", entitlementKey: "trucks", unitPriceKobo: NGN(4_000) },
  { code: "extra-users-5", name: "5 extra users", entitlementKey: "users", unitPriceKobo: NGN(5_000) },
  { code: "ai-credits-1000", name: "1,000 AI credits", entitlementKey: "aiCredits", unitPriceKobo: NGN(7_500) },
  { code: "client-portal", name: "Client portal", entitlementKey: "clientPortal", unitPriceKobo: NGN(20_000) },
] as const;

/** Minimal client surface so the seed works with the raw or the extended client. */
/* eslint-disable @typescript-eslint/no-explicit-any */
type Delegate = Record<"upsert" | "findFirst" | "findMany" | "create" | "update", (args: any) => PromiseLike<any>>;
type CatalogueDb = {
  billingPlan: Pick<Delegate, "upsert" | "update">;
  billingPlanVersion: Pick<Delegate, "findMany" | "create" | "update">;
  billingAddon: Pick<Delegate, "upsert" | "update">;
};
/* eslint-enable @typescript-eslint/no-explicit-any */

/**
 * Idempotent. Creates missing plans (published), a version 1 for plans without
 * any version, and missing add-ons. An untouched placeholder from the earlier
 * seed (a single ₦0 DRAFT version 1 that was never sold) is upgraded to the
 * realistic price. Anything staff have priced or published is never changed.
 */
export async function seedBillingCatalogue(db: CatalogueDb): Promise<{ plans: number; versionsCreated: number; placeholdersPriced: number; addons: number }> {
  let versionsCreated = 0;
  let placeholdersPriced = 0;
  for (const p of SEED_PLANS) {
    const plan = await db.billingPlan.upsert({
      where: { code: p.code },
      create: { code: p.code, name: p.name, description: p.description, sortOrder: p.sortOrder, status: "ACTIVE" },
      update: {},
    });
    const versions = (await db.billingPlanVersion.findMany({ where: { planId: plan.id } })) as Array<{ id: string; version: number; priceKobo: bigint; status: string }>;
    if (!versions.length) {
      await db.billingPlanVersion.create({
        data: { planId: plan.id, version: 1, interval: p.interval, priceKobo: BigInt(p.priceKobo), trialDays: p.trialDays, entitlements: p.entitlements, status: "ACTIVE" },
      });
      versionsCreated++;
    } else if (!p.system && versions.length === 1 && versions[0].version === 1 && versions[0].status === "DRAFT" && BigInt(versions[0].priceKobo) === BigInt(0)) {
      await db.billingPlanVersion.update({
        where: { id: versions[0].id },
        data: { priceKobo: BigInt(p.priceKobo), interval: p.interval, trialDays: p.trialDays, entitlements: p.entitlements, status: "ACTIVE" },
      });
      await db.billingPlan.update({ where: { id: plan.id }, data: { status: "ACTIVE", description: p.description } });
      placeholdersPriced++;
    }
  }
  for (const a of SEED_ADDONS) {
    const addon = await db.billingAddon.upsert({
      where: { code: a.code },
      create: { code: a.code, name: a.name, entitlementKey: a.entitlementKey, unitPriceKobo: BigInt(a.unitPriceKobo), status: "ACTIVE" },
      update: {},
    });
    if (addon.status === "DRAFT" && BigInt(addon.unitPriceKobo) === BigInt(0)) {
      await db.billingAddon.update({ where: { code: a.code }, data: { unitPriceKobo: BigInt(a.unitPriceKobo), status: "ACTIVE" } });
    }
  }
  return { plans: SEED_PLANS.length, versionsCreated, placeholdersPriced, addons: SEED_ADDONS.length };
}
