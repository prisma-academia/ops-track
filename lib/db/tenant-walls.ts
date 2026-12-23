import { basePrisma } from "@/lib/db/base-client";
import { COMPOSITE_TENANT_FKS, RLS_CONTEXTS, type RlsContext } from "@/lib/db/rls-contexts";

/**
 * ARCH-012: what the database itself enforces of the tenant walls, read from
 * the Postgres system catalogue (no tenant rows). Raw SQL is banned on the
 * tenant-scoped client, so these fixed statements live here, below it, like
 * lib/db/partition-catalog.ts. Table and constraint names come from the fixed
 * lists in lib/db/rls-contexts.ts and are bound as parameters.
 */

export type RlsTableStatus = { context: RlsContext; table: string; exists: boolean; rlsEnabled: boolean; rlsForced: boolean; policies: number };
export type CompositeFkStatus = { constraint: string; table: string; column: string; parentTable: string; exists: boolean; validated: boolean };
export type RuntimeRoleStatus = { role: string; superuser: boolean; bypassRls: boolean; ownsRlsTables: boolean; policiesBind: boolean };
export type TenantWallStatus = { role: RuntimeRoleStatus; rlsTables: RlsTableStatus[]; compositeFks: CompositeFkStatus[] };

type ClassRow = { relname: string; relrowsecurity: boolean; relforcerowsecurity: boolean; policies: bigint | number; owned: boolean };
type ConRow = { conname: string; convalidated: boolean };
type RoleRow = { rolname: string; rolsuper: boolean; rolbypassrls: boolean };

const RLS_TABLES = Object.entries(RLS_CONTEXTS).flatMap(([context, c]) => c.tables.map((table) => ({ context: context as RlsContext, table })));

/** Names of the composite tenant FKs that exist and are VALIDATED (legacy rows checked), so the database refuses every cross-tenant row. */
export async function validatedCompositeFks(): Promise<Set<string>> {
  const names = COMPOSITE_TENANT_FKS.map((f) => f.constraint);
  const rows = await basePrisma.$queryRaw<ConRow[]>`
    SELECT con.conname, con.convalidated FROM pg_constraint con JOIN pg_namespace n ON n.oid = con.connamespace
    WHERE n.nspname = current_schema() AND con.contype = 'f' AND con.conname = ANY(${names})`;
  return new Set(rows.filter((r) => r.convalidated).map((r) => r.conname));
}

/** The console status view: RLS per pilot table, the composite FKs, and whether the runtime role is subject to the policies at all. */
export async function tenantWallStatus(): Promise<TenantWallStatus> {
  const tables = RLS_TABLES.map((t) => t.table);
  const names = COMPOSITE_TENANT_FKS.map((f) => f.constraint);
  const [classes, cons, roles] = await Promise.all([
    basePrisma.$queryRaw<ClassRow[]>`
      SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity,
             (SELECT count(*) FROM pg_policy p WHERE p.polrelid = c.oid) AS policies,
             pg_has_role(current_user, c.relowner, 'USAGE') AS owned
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = current_schema() AND c.relname = ANY(${tables}) AND c.relkind IN ('r', 'p')`,
    basePrisma.$queryRaw<ConRow[]>`
      SELECT con.conname, con.convalidated FROM pg_constraint con JOIN pg_namespace n ON n.oid = con.connamespace
      WHERE n.nspname = current_schema() AND con.contype = 'f' AND con.conname = ANY(${names})`,
    basePrisma.$queryRaw<RoleRow[]>`SELECT rolname, rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`,
  ]);
  const byTable = new Map(classes.map((c) => [c.relname, c]));
  const byCon = new Map(cons.map((c) => [c.conname, c]));
  const rlsTables: RlsTableStatus[] = RLS_TABLES.map(({ context, table }) => {
    const c = byTable.get(table);
    return { context, table, exists: Boolean(c), rlsEnabled: c?.relrowsecurity ?? false, rlsForced: c?.relforcerowsecurity ?? false, policies: Number(c?.policies ?? 0) };
  });
  const compositeFks: CompositeFkStatus[] = COMPOSITE_TENANT_FKS.map((f) => {
    const c = byCon.get(f.constraint);
    return { constraint: f.constraint, table: f.table, column: f.column, parentTable: f.parentTable, exists: Boolean(c), validated: c?.convalidated ?? false };
  });
  const r = roles[0];
  // A table owner skips its own policies unless FORCE ROW LEVEL SECURITY is set.
  const ownsRlsTables = classes.some((c) => c.owned && !c.relforcerowsecurity);
  const role: RuntimeRoleStatus = {
    role: r?.rolname ?? "unknown",
    superuser: r?.rolsuper ?? false,
    bypassRls: r?.rolbypassrls ?? false,
    ownsRlsTables,
    policiesBind: Boolean(r) && !r.rolsuper && !r.rolbypassrls && !ownsRlsTables,
  };
  return { role, rlsTables, compositeFks };
}
