import { prisma } from "@/lib/db/client";
import { activeRlsContexts, type TenantDb } from "@/lib/db/rls";
import type { RlsContext } from "@/lib/db/rls-contexts";
import { requireTenantId } from "@/lib/db/tenant-context";

/**
 * ARCH-003: what every repository is built from. A `TenantScope` can only be
 * made here, from the tenant bound to the request (auth guards bind it via
 * `enterContext`), so a repository can't be called without context or
 * pointed at another tenant by passing an id. Repositories put `tenantId` in
 * every `where` themselves; the Prisma guard (lib/db/extension.ts) stays the
 * second wall, and RLS (ARCH-012) the third when its context is switched on.
 */
declare const scopeBrand: unique symbol;
export type TenantScope = {
  readonly tenantId: string;
  /** The tenant-guarded client, or the open transaction. */
  readonly db: TenantDb;
  readonly inTransaction: boolean;
  readonly [scopeBrand]: true;
};

const make = (tenantId: string, db: TenantDb, inTransaction: boolean) => ({ tenantId, db, inTransaction }) as TenantScope;

/** Reads outside a transaction. Throws when no tenant context is bound. */
export function tenantScope(): TenantScope {
  return make(requireTenantId(), prisma, false);
}

/**
 * Run `fn` in one transaction bound to the request's tenant. With `rls`, the
 * contexts the workspace has switched on are bound too (SET LOCAL), so the
 * database policies apply to every query `fn` makes through the scope.
 */
export async function inTenantTransaction<T>(fn: (scope: TenantScope) => Promise<T>, opts: { rls?: RlsContext | readonly RlsContext[] } = {}): Promise<T> {
  const tenantId = requireTenantId();
  const wanted: readonly RlsContext[] = opts.rls === undefined ? [] : typeof opts.rls === "string" ? [opts.rls] : opts.rls;
  const active = wanted.length ? await activeRlsContexts(tenantId, wanted) : [];
  return prisma.$transaction(async (tx) => {
    if (active.length) await tx.$bindTenantRls(active);
    return fn(make(tenantId, tx, true));
  });
}
