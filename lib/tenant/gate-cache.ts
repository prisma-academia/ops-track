import { prisma } from "@/lib/db/client";
import { createTtlCache } from "@/lib/cache/ttl";
import { invalidateTenantAccess } from "@/lib/billing/access";

/**
 * ARCH-010: the tenant fields every guard reads (status, settings, modules),
 * cached for 15 s per process. Changes made here invalidate at once; another
 * instance sees them within 15 s. That bound applies to suspension too, and
 * sessions are revoked on suspend/archive, so access ends on the next request.
 */
const TTL_MS = 15_000;

const select = {
  status: true,
  settingsJson: true,
  readOnlyAt: true,
  activeModules: true,
  modules: { where: { status: "ACTIVE" as const } },
};

type Gate = NonNullable<Awaited<ReturnType<typeof load>>>;
const cache = createTtlCache<Gate | null>({ ttlMs: TTL_MS });

function load(tenantId: string) {
  return prisma.tenant.findUnique({ where: { id: tenantId }, select });
}

export function loadTenantGate(tenantId: string) {
  return cache.getOrLoad(tenantId, () => load(tenantId));
}

/** Call after changing a tenant's status, settings or modules. */
export function invalidateTenant(tenantId: string) {
  cache.delete(tenantId);
  invalidateTenantAccess(tenantId);
}

export function clearTenantGateCache() {
  cache.clear();
}
