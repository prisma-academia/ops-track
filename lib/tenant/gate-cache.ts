import { prisma } from "@/lib/db/client";
import { createSharedCache } from "@/lib/cache/shared";
import { invalidateTenantAccess } from "@/lib/billing/access";
import { invalidateTenantSlug } from "@/lib/tenant/by-slug";

/**
 * ARCH-010: the tenant fields every guard reads (status, settings, modules).
 * Two tiers (lib/cache/shared.ts): 15 s in each process, 5 min in the shared
 * Redis. `invalidateTenant` clears both and tells every other process at once
 * (pub/sub); if that message is lost, a process sees the change within 15 s.
 * Suspend/archive also revoke sessions, so access ends on the next request.
 */
const select = {
  status: true,
  settingsJson: true,
  readOnlyAt: true,
  activeModules: true,
  /** Q5: the workspace two-step sign-in policy (lib/auth/tenant-mfa-policy.ts). */
  staffMfaPolicy: true,
  /** Q5 follow-up: the enrolment grace period in days. */
  staffMfaGraceDays: true,
  modules: { where: { status: "ACTIVE" as const } },
};

type Gate = NonNullable<Awaited<ReturnType<typeof load>>>;
const cache = createSharedCache<Gate | null>({ name: "tenant-gate", ttlMs: 15_000, redisTtlSec: 300 });

function load(tenantId: string) {
  return prisma.tenant.findUnique({ where: { id: tenantId }, select });
}

export function loadTenantGate(tenantId: string) {
  return cache.get(tenantId, () => load(tenantId));
}

/**
 * Call after changing a tenant's status, settings, modules, name or slug.
 * Local copies go at once; the Redis copies and other processes follow
 * (await the result where the next read must see the change everywhere).
 */
export function invalidateTenant(tenantId: string): Promise<void> {
  return Promise.all([cache.invalidate(tenantId), invalidateTenantAccess(tenantId), invalidateTenantSlug(tenantId)]).then(() => undefined);
}

export function clearTenantGateCache() {
  cache.clearLocal();
}
