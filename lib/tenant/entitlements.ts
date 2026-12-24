import { DomainError } from "@/lib/api/domain-error";
import { selfServeBillingEnabled, tenantAccess } from "@/lib/billing/access";
import type { Entitlements } from "@/lib/billing/entitlements";
import { cachedTenantEntitlements } from "@/lib/billing/limits";
import { loadTenantGate } from "./gate-cache";
import { parseTenantSettings } from "./settings";

/**
 * TEN-001: one answer to "what may this workspace do?". It joins what used to
 * be read in four places:
 *   - the workspace's status and platform switches (gate: suspended, archived,
 *     maintenance, client portal, API access),
 *   - the modules switched on for it (Tenant.activeModules),
 *   - its plan entitlements (plan + add-ons + staff overrides, BIL-005):
 *     modules in the plan, limits and feature flags,
 *   - its billing access (full / read-only / billing-only, BIL-012).
 * Guards enforce it (lib/auth/guards.ts, page-guards.ts, the AI gateway) and
 * the UI reads it to hide or upsell (GET /api/tenant/entitlements).
 *
 * Plan rules apply only with self-serve billing on (D-22) and a subscription
 * row; otherwise the plan side is "everything" (legacy, staff-managed deals).
 * All reads are cached (gate 15 s, entitlements and access 30 s per process).
 */
export type Module = "STATION" | "FLEET";

export type WorkspaceEntitlements = {
  status: string;
  /** Modules the workspace can use now: switched on for it AND in its plan. */
  modules: Module[];
  /** Modules switched on but not in the plan (the UI shows these as an upsell). */
  modulesNeedingUpgrade: Module[];
  limits: Pick<Entitlements, "stations" | "trucks" | "users" | "clients" | "aiCredits">;
  features: Record<string, boolean>;
  switches: { clientPortal: boolean; apiAccess: boolean; maintenance: boolean; readOnly: boolean };
  billing: { enabled: boolean; access: "full" | "read_only" | "billing_only"; planRules: boolean };
};

/** Pure: combine the parts. Exported for tests. */
export function combineEntitlements(input: {
  status: string;
  activeModules: string[];
  settingsJson: unknown;
  readOnly: boolean;
  plan: Entitlements | null;
  billingEnabled: boolean;
  access: "full" | "read_only" | "billing_only" | null;
}): WorkspaceEntitlements {
  const settings = parseTenantSettings(input.settingsJson);
  const on = input.activeModules.filter((m): m is Module => m === "STATION" || m === "FLEET");
  const planModules = input.plan?.modules ?? (["STATION", "FLEET"] as Module[]);
  const features = input.plan?.features ?? {};
  return {
    status: input.status,
    modules: on.filter((m) => planModules.includes(m)),
    modulesNeedingUpgrade: on.filter((m) => !planModules.includes(m)),
    limits: {
      stations: input.plan?.stations ?? null,
      trucks: input.plan?.trucks ?? null,
      users: input.plan?.users ?? null,
      clients: input.plan?.clients ?? null,
      aiCredits: input.plan?.aiCredits ?? null,
    },
    features,
    switches: {
      // A plan can leave the portal out (feature `clientPortal: false`, e.g. sold as an add-on).
      clientPortal: settings.allowClientPortal && features.clientPortal !== false,
      apiAccess: settings.allowApiAccess && features.apiAccess !== false,
      maintenance: settings.maintenanceMode,
      readOnly: input.readOnly,
    },
    billing: { enabled: input.billingEnabled, access: input.access ?? "full", planRules: !!input.plan },
  };
}

/** Plan entitlements, or null when plan rules don't apply (billing off, or no subscription). */
export async function planEntitlements(tenantId: string): Promise<Entitlements | null> {
  if (!selfServeBillingEnabled()) return null;
  return cachedTenantEntitlements(tenantId);
}

/** Call with the tenant (or platform) context bound. */
export async function resolveEntitlements(tenantId: string): Promise<WorkspaceEntitlements | null> {
  const tenant = await loadTenantGate(tenantId);
  if (!tenant) return null;
  const [plan, access] = await Promise.all([planEntitlements(tenantId), tenantAccess(tenantId)]);
  return combineEntitlements({
    status: tenant.status,
    activeModules: tenant.activeModules,
    settingsJson: tenant.settingsJson,
    readOnly: !!tenant.readOnlyAt,
    plan,
    billingEnabled: selfServeBillingEnabled(),
    access: access?.access ?? null,
  });
}

const MODULE_LABEL: Record<Module, string> = { STATION: "Station", FLEET: "Fleet" };

/** Is `module` in the plan? True when plan rules don't apply. */
export function moduleInPlan(plan: Entitlements | null, module: Module): boolean {
  return !plan || plan.modules.includes(module);
}

/** Guards: 402 when the module is switched on but the plan doesn't include it. */
export async function assertModuleInPlan(tenantId: string, module: Module): Promise<void> {
  if (moduleInPlan(await planEntitlements(tenantId), module)) return;
  throw new DomainError(402, "module_not_in_plan", `Your plan doesn't include the ${MODULE_LABEL[module]} module. The workspace owner can upgrade in Billing.`);
}

/** A plan feature flag. Absent = allowed (`fallback`), so plans written before a flag existed keep it. */
export async function planFeature(tenantId: string, key: string, fallback = true): Promise<boolean> {
  const plan = await planEntitlements(tenantId);
  if (!plan) return true;
  return plan.features[key] ?? fallback;
}

export async function assertPlanFeature(tenantId: string, key: string, label: string, fallback = true): Promise<void> {
  if (await planFeature(tenantId, key, fallback)) return;
  throw new DomainError(402, "plan_feature_missing", `${label} isn't part of your plan. The workspace owner can add it in Billing.`);
}

/**
 * AI credits (plan limit `aiCredits`, add-on "extra 1,000 AI credits"): one
 * credit is one successful AI answer in the calendar month. Null = no limit.
 */
export async function aiCreditsLimit(tenantId: string): Promise<number | null> {
  const plan = await planEntitlements(tenantId);
  if (!plan) return null;
  // TEN-001 (follow-up): a plan with feature `ai: false` has no AI at all (an
  // add-on with entitlementKey "ai" turns it back on, BIL-005).
  if (plan.features.ai === false) return 0;
  return plan.aiCredits;
}
