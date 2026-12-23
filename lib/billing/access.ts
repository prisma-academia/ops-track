import { prisma } from "@/lib/db/client";
import type { WritePolicy } from "@/lib/db/tenant-context";
import { accessFor, type AccessDecision, type SubStatus } from "./lifecycle";
import { getBillingPolicy } from "./policy";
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

const TTL_MS = 30_000;
const MAX = 5_000;
const cache = new Map<string, { at: number; decision: AccessDecision | null }>();

export function invalidateTenantAccess(tenantId: string): void {
  cache.delete(tenantId);
  entitlementCache.delete(tenantId);
}

export async function tenantAccess(tenantId: string, now = new Date()): Promise<AccessDecision | null> {
  if (!selfServeBillingEnabled()) return null;
  const hit = cache.get(tenantId);
  if (hit && now.getTime() - hit.at < TTL_MS) return hit.decision;
  const sub = await prisma.billingSubscription.findUnique({
    where: { tenantId },
    select: { status: true, trialEndsAt: true, currentPeriodEnd: true, graceEndsAt: true, cancelAtPeriodEnd: true },
  });
  const decision = sub ? accessFor({ ...sub, status: sub.status as SubStatus }, now, await getBillingPolicy()) : null;
  if (cache.size >= MAX) cache.delete(cache.keys().next().value as string);
  cache.set(tenantId, { at: now.getTime(), decision });
  return decision;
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
