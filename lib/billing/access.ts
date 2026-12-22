import { prisma } from "@/lib/db/client";
import type { WritePolicy } from "@/lib/db/tenant-context";
import { accessFor, type AccessDecision, type SubStatus } from "./lifecycle";
import { getBillingPolicy } from "./policy";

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

export function writePolicyFor(decision: AccessDecision | null): WritePolicy | undefined {
  if (!decision || decision.access === "full") return undefined;
  return { access: decision.access, captureUntil: decision.captureUntil?.getTime() };
}
