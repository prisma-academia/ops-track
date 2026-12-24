import { prisma } from "@/lib/db/client";
import type { WritePolicy } from "@/lib/db/tenant-context";
import { accessFor, type AccessDecision, type SubStatus } from "./lifecycle";
import { getBillingPolicy } from "./policy";
import { createSharedCache } from "@/lib/cache/shared";
import { entitlementCache } from "./entitlement-cache";

/**
 * BIL-012: billing access for a tenant. Off unless BILLING_SELF_SERVE=true
 * (D-22), so the legacy trial/suspend flow keeps working until billing goes
 * live. Tenants without a BillingSubscription row get full access (legacy).
 * Must be called with the tenant (or platform) context bound.
 */
export function selfServeBillingEnabled(): boolean {
  return process.env.BILLING_SELF_SERVE === "true";
}

/**
 * ARCH-010: the subscription row is kept in the shared two-tier cache (30 s
 * per process, 5 min in Redis). The decision is computed from it on every
 * call, so trial and grace ends still take effect on time. Billing changes,
 * including those made by the worker's jobs, clear it in every process.
 */
const subSelect = { status: true, trialEndsAt: true, currentPeriodEnd: true, graceEndsAt: true, cancelAtPeriodEnd: true } as const;
type SubRow = { status: string; trialEndsAt: Date | null; currentPeriodEnd: Date | null; graceEndsAt: Date | null; cancelAtPeriodEnd: boolean };
const subs = createSharedCache<SubRow | null>({ name: "billing-sub", ttlMs: 30_000, redisTtlSec: 300 });

export function invalidateTenantAccess(tenantId: string): Promise<void> {
  entitlementCache.delete(tenantId);
  return subs.invalidate(tenantId);
}

export async function tenantAccess(tenantId: string, now = new Date()): Promise<AccessDecision | null> {
  if (!selfServeBillingEnabled()) return null;
  const sub: SubRow | null = await subs.get(tenantId, () => prisma.billingSubscription.findUnique({ where: { tenantId }, select: subSelect }));
  return sub ? accessFor({ ...sub, status: sub.status as SubStatus }, now, await getBillingPolicy()) : null;
}

/** CON-003: console staff set the workspace read-only (lib/tenant/lifecycle.ts setTenantReadOnlyTx). */
export const PLATFORM_READ_ONLY_POLICY: WritePolicy = {
  access: "read_only",
  message: "This workspace has been made read-only by OpsTrack support. You can still view and export data. Contact support to make changes.",
};

export function writePolicyFor(decision: AccessDecision | null, platformReadOnly = false): WritePolicy | undefined {
  if (platformReadOnly) return PLATFORM_READ_ONLY_POLICY;
  if (!decision || decision.access === "full") return undefined;
  return { access: decision.access, captureUntil: decision.captureUntil?.getTime() };
}
