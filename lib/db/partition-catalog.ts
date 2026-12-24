import { basePrisma } from "@/lib/db/base-client";

/**
 * DM-010: the only raw SQL behind partition upkeep. Raw SQL is banned on the
 * tenant-scoped client (lib/db/extension.ts), so these two fixed statements
 * live here, below it. They read the Postgres system catalogue (no tenant
 * rows) and call the maintenance function from the migration. Table names
 * must come from the fixed candidate list in lib/maintenance/partitions.ts;
 * they are bound as parameters, never spliced into the SQL.
 */
export type TableCatalogRow = { relname: string; relkind: string; reltuples: number; total_bytes: bigint | number; partitions: bigint | number; newest_bound: string | null };

export async function tableCatalog(names: readonly string[]): Promise<TableCatalogRow[]> {
  return basePrisma.$queryRaw<TableCatalogRow[]>`
    SELECT c.relname, c.relkind::text AS relkind, c.reltuples::float8 AS reltuples,
           pg_total_relation_size(c.oid) AS total_bytes,
           (SELECT count(*) FROM pg_inherits i WHERE i.inhparent = c.oid) AS partitions,
           (SELECT pg_get_expr(p.relpartbound, p.oid) FROM pg_inherits i JOIN pg_class p ON p.oid = i.inhrelid
             WHERE i.inhparent = c.oid ORDER BY p.relname DESC LIMIT 1) AS newest_bound
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = current_schema() AND c.relname = ANY(${[...names]}) AND c.relkind IN ('r', 'p')`;
}

/** Creates this month's and the next `monthsAhead` partitions of a partitioned table; returns how many were made. */
export async function ensureMonthlyPartitions(table: string, monthsAhead: number): Promise<number> {
  const r = await basePrisma.$queryRaw<Array<{ n: number }>>`SELECT "opstrack_ensure_monthly_partitions"(quote_ident(${table})::regclass, ${monthsAhead}::int) AS n`;
  return Number(r[0]?.n ?? 0);
}
