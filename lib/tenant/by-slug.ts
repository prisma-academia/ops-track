import { cache } from "react";
import { prisma } from "@/lib/db/client";
import { createSharedCache } from "@/lib/cache/shared";

/**
 * H-7: one tenant lookup per request. Layouts, metadata, locale and page
 * context all ask for the current host's tenant; React `cache()` memoises the
 * query for the duration of a server render. (Tenant is a global model.)
 *
 * ARCH-010: across requests the row is also kept in the shared two-tier cache
 * (15 s per process, 5 min in Redis), cleared by `invalidateTenant()`.
 */
const select = {
  id: true,
  slug: true,
  name: true,
  status: true,
  settingsJson: true,
  companyEmail: true,
  companyPhone: true,
  addressLine1: true,
  addressLine2: true,
  city: true,
  region: true,
  country: true,
} as const;

type TenantBySlug = Awaited<ReturnType<typeof load>>;
const shared = createSharedCache<TenantBySlug>({ name: "tenant-slug", ttlMs: 15_000, redisTtlSec: 300 });
// Slugs this process has served per tenant, so a renamed slug's old entry is cleared too.
const slugsOf = new Map<string, Set<string>>();

function load(slug: string) {
  return prisma.tenant.findUnique({ where: { slug }, select });
}

export const tenantBySlug = cache(async (slug: string) => {
  const row = await shared.get(slug, () => load(slug));
  if (row) {
    const seen = slugsOf.get(row.id) ?? new Set<string>();
    seen.add(slug);
    if (slugsOf.size > 5_000) slugsOf.clear();
    slugsOf.set(row.id, seen);
  }
  return row;
});

/** Called by `invalidateTenant()`: clears the tenant's entries under its current and any earlier slug. */
export async function invalidateTenantSlug(tenantId: string): Promise<void> {
  const slugs = new Set(slugsOf.get(tenantId) ?? []);
  slugsOf.delete(tenantId);
  for (const s of slugs) void shared.invalidate(s);
  try {
    const row = await prisma.tenant.findUnique({ where: { id: tenantId }, select: { slug: true } });
    if (row?.slug && !slugs.has(row.slug)) await shared.invalidate(row.slug);
  } catch {
    // The entry expires on its TTL.
  }
}
