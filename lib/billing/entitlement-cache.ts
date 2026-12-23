import { createTtlCache } from "@/lib/cache/ttl";
import type { Entitlements } from "./entitlements";

/**
 * TEN-001: plan entitlements read on every guarded request are cached for
 * 30 s per process (the same bound as billing access). Every billing change
 * calls invalidateTenantAccess(), which clears this too; another instance
 * sees the change within 30 s.
 */
export const entitlementCache = createTtlCache<Entitlements | null>({ ttlMs: 30_000 });
