import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { selfServeBillingEnabled } from "./access";
import { checkLimit, computeEntitlements, type Entitlements, type LimitKey } from "./entitlements";
import { entitlementCache } from "./entitlement-cache";

/**
 * BIL-005: plan limits at create time. No-ops unless self-serve billing is
 * on and the tenant has a BillingSubscription. Call with tenant context bound.
 */
export async function tenantEntitlements(tenantId: string): Promise<Entitlements | null> {
  const sub = await prisma.billingSubscription.findUnique({
    where: { tenantId },
    select: {
      overrides: true,
      planVersion: { select: { entitlements: true } },
      items: { select: { quantity: true, addon: { select: { entitlementKey: true } } } },
    },
  });
  if (!sub) return null;
  return computeEntitlements({
    plan: sub.planVersion.entitlements,
    addons: sub.items.map((i) => ({ entitlementKey: i.addon.entitlementKey, quantity: i.quantity })),
    overrides: sub.overrides,
  });
}

/** TEN-001: the same, cached 30 s per process (cleared by invalidateTenantAccess). For guards and UI gating. */
export function cachedTenantEntitlements(tenantId: string): Promise<Entitlements | null> {
  return entitlementCache.getOrLoad(tenantId, () => tenantEntitlements(tenantId));
}

export async function usageFor(tenantId: string, key: Exclude<LimitKey, "aiCredits">): Promise<number> {
  switch (key) {
    case "stations":
      return prisma.station.count({ where: { tenantId } });
    case "trucks":
      return prisma.truck.count({ where: { tenantId, isActive: true } });
    case "users":
      return prisma.tenantUser.count({ where: { tenantId, status: "ACTIVE" } });
    case "clients":
      return prisma.client.count({ where: { tenantId, status: "ACTIVE" } });
  }
}

const LABEL: Record<Exclude<LimitKey, "aiCredits">, string> = {
  stations: "stations",
  trucks: "trucks",
  users: "active users",
  clients: "active clients",
};

export async function assertWithinPlanLimit(tenantId: string, key: Exclude<LimitKey, "aiCredits">, adding = 1): Promise<void> {
  if (!selfServeBillingEnabled()) return;
  const e = await tenantEntitlements(tenantId);
  if (!e) return;
  const r = checkLimit(e, key, await usageFor(tenantId, key), adding);
  if (!r.ok) {
    throw new DomainError(
      402,
      "plan_limit_reached",
      `Your plan includes ${r.limit} ${LABEL[key]} and ${r.used} are in use. Upgrade or add more in Billing.`,
    );
  }
}
