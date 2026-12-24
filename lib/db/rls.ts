import { prisma } from "@/lib/db/client";
import { resolveRequestContext } from "@/lib/db/resolve-context";
import { RLS_CONTEXTS, type RlsContext } from "@/lib/db/rls-contexts";
import { isFeatureEnabled } from "@/lib/ops/flags";

/**
 * ARCH-012: the third tenant wall, Postgres row level security, as an opt-in
 * pilot on three contexts (`lib/db/rls-contexts.ts`).
 *
 * The Prisma tenant guard (`lib/db/extension.ts`) stays the primary wall and
 * runs on every query inside `fn` as usual. When the workspace's console
 * switch for the context is on, `fn` additionally runs in a transaction that
 * first binds `app.tenant_id` and `app.rls_contexts` (SET LOCAL), so the
 * database policies only return and accept that tenant's rows. With the
 * switch off, in platform context, or without a tenant, `fn` simply gets the
 * normal client: no transaction, no extra round trips, no behaviour change.
 *
 * The policies only bind a database role that is subject to RLS (not a
 * superuser, not the table owner, no BYPASSRLS): see todov1/15 for the
 * `opstrack_app` runtime role.
 *
 * `fn` must use the `db` it is given (not the global `prisma`), or its
 * queries run outside the bound transaction.
 */
export type TenantDb = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

export async function activeRlsContexts(tenantId: string, contexts: readonly RlsContext[]): Promise<RlsContext[]> {
  const on: RlsContext[] = [];
  for (const c of contexts) {
    if (await isFeatureEnabled(tenantId, RLS_CONTEXTS[c].flag)) on.push(c);
  }
  return on;
}

export async function withTenantRls<T>(
  context: RlsContext | readonly RlsContext[],
  fn: (db: TenantDb) => Promise<T>,
): Promise<T> {
  const wanted: readonly RlsContext[] = typeof context === "string" ? [context] : context;
  const ctx = await resolveRequestContext();
  if (!ctx?.tenantId) return fn(prisma);
  const active = await activeRlsContexts(ctx.tenantId, wanted);
  if (active.length === 0) return fn(prisma);
  return prisma.$transaction(async (tx) => {
    await tx.$bindTenantRls(active);
    return fn(tx);
  });
}
