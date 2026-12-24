import { prisma } from "@/lib/db/client";
import type { Prisma } from "@/lib/generated/prisma/client";
import { getContext } from "@/lib/db/tenant-context";

/**
 * ARCH-003: by-id reads for code that runs in two places: inside a request
 * (a tenant is bound by the auth guards) and in system paths (outbox
 * subscribers, ledger syncs, jobs) where the tenant is learnt from the
 * record itself. `tenantScope()` can't serve the second case, because it
 * needs a bound tenant.
 *
 * With a tenant bound, the id is looked up inside that tenant only, so an id
 * from another workspace reads as "not found". Without one (platform
 * context), the Prisma guard (lib/db/extension.ts) still decides whether the
 * read may run at all. Each reader keeps the caller's `select`, so the
 * returned type is exactly what the caller asked for.
 */
function boundTenant(): { tenantId: string } | Record<string, never> {
  const tenantId = getContext()?.tenantId;
  return tenantId ? { tenantId } : {};
}

/**
 * `findFirst({ where: { id, tenantId? }, select })` on a delegate. The
 * generic `select` is too deep for the extended client's types to check, so
 * the call is made through a plain signature and the payload type is restored
 * by each reader below.
 */
type FirstBy = { findFirst(args: { where: Record<string, unknown>; select: object }): Promise<unknown> };
function firstById(delegate: unknown, id: string, select: object): Promise<unknown> {
  return (delegate as FirstBy).findFirst({ where: { id, ...boundTenant() }, select });
}

export const records = {
  async tenantUser<S extends Prisma.TenantUserSelect>(id: string, select: S) {
    return firstById(prisma.tenantUser, id, select) as Promise<Prisma.TenantUserGetPayload<{ select: S }> | null>;
  },

  async client<S extends Prisma.ClientSelect>(id: string, select: S) {
    return firstById(prisma.client, id, select) as Promise<Prisma.ClientGetPayload<{ select: S }> | null>;
  },

  async clientFuelOrder<S extends Prisma.ClientFuelOrderSelect>(id: string, select: S) {
    return firstById(prisma.clientFuelOrder, id, select) as Promise<Prisma.ClientFuelOrderGetPayload<{ select: S }> | null>;
  },

  async cashMovement<S extends Prisma.CashMovementSelect>(id: string, select: S) {
    return firstById(prisma.cashMovement, id, select) as Promise<Prisma.CashMovementGetPayload<{ select: S }> | null>;
  },

  async transaction<S extends Prisma.TransactionSelect>(id: string, select: S) {
    return firstById(prisma.transaction, id, select) as Promise<Prisma.TransactionGetPayload<{ select: S }> | null>;
  },

  async bankStatementLine<S extends Prisma.BankStatementLineSelect>(id: string, select: S) {
    return firstById(prisma.bankStatementLine, id, select) as Promise<Prisma.BankStatementLineGetPayload<{ select: S }> | null>;
  },
};

export type Records = typeof records;
