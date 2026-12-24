import { Client } from "pg";
import { basePrisma } from "@/lib/db/base-client";
import { env } from "@/lib/env";
import { DomainError } from "@/lib/api/domain-error";

/**
 * OPS-008 (`15` §12, tenant-level restore): bring back one workspace's rows
 * from a backup without restoring everyone. The operator restores the backup
 * into a scratch database (runbook step, as for a drill) and sets
 * RESTORE_DRILL_DATABASE_URL on the app. Then:
 *
 *   1. `tenantRestorePreview` lists, per table that has a "tenantId" column,
 *      how many of the workspace's rows the backup holds, how many the live
 *      database holds, and which ids exist only in the backup (deleted since).
 *      Read only on both sides.
 *   2. `copyTenantRows` copies chosen rows (by id, one table at a time, at
 *      most COPY_MAX_IDS) from the backup into live, in one transaction.
 *      Rows that exist in live are never touched (ON CONFLICT DO NOTHING), and
 *      only rows whose tenantId is the workspace's are read from the backup.
 *
 * Child tables without a tenantId column (lib/db/scoped-models.ts
 * UNSCOPED_CHILDREN) are not listed: copy the parent first, then restore
 * those with SQL from the runbook. Foreign keys decide the order: copy
 * parents (stations, tanks) before children (dips, sales logs). The source
 * URL comes from the environment only, never from a request.
 *
 * Raw SQL is banned on the tenant-scoped client, so this lives in lib/db and
 * uses the base client, like restore-check.ts.
 */

/** Ids compared per table in a preview; past this the table is marked truncated. */
export const PREVIEW_SCAN_LIMIT = 20_000;
/** Missing ids returned per table in a preview. */
export const PREVIEW_SAMPLE = 50;
/** Rows copied per call. */
export const COPY_MAX_IDS = 500;

export type TenantRestoreTable = {
  table: string;
  inBackup: number;
  inLive: number;
  /** Ids in the backup (within the scanned ones) that live no longer has. */
  missingInLive: number;
  sampleMissingIds: string[];
  truncated: boolean;
};

export type TenantRestorePreview = { tenantId: string; checkedAt: string; tables: TenantRestoreTable[]; skipped: string[] };

const IDENT = /^[A-Za-z_][A-Za-z0-9_]{0,62}$/;
const quote = (t: string) => `"${t.replace(/"/g, '""')}"`;

export function tenantRestoreConfigured(): boolean {
  return Boolean(env.RESTORE_DRILL_DATABASE_URL) && env.RESTORE_DRILL_DATABASE_URL !== env.DATABASE_URL;
}

function sourceUrl(): string {
  const url = env.RESTORE_DRILL_DATABASE_URL;
  if (!url) throw new DomainError(409, "restore_source_unconfigured", "No restored copy is set. Restore the backup into a scratch database and set RESTORE_DRILL_DATABASE_URL first.");
  if (url === env.DATABASE_URL) throw new DomainError(409, "restore_source_unconfigured", "RESTORE_DRILL_DATABASE_URL points at the live database.");
  return url;
}

async function withSource<T>(fn: (c: Client) => Promise<T>): Promise<T> {
  const c = new Client({ connectionString: sourceUrl(), statement_timeout: 120_000, connectionTimeoutMillis: 10_000 });
  await c.connect();
  try {
    await c.query("SET default_transaction_read_only = on");
    return await fn(c);
  } finally {
    await c.end().catch(() => undefined);
  }
}

/** Pure: the tables to look at, from the columns of the backup's public schema. */
export function restorableTables(columns: Array<{ table_name: string; column_name: string }>): string[] {
  const byTable = new Map<string, Set<string>>();
  for (const c of columns) {
    const set = byTable.get(c.table_name) ?? new Set<string>();
    set.add(c.column_name);
    byTable.set(c.table_name, set);
  }
  return [...byTable]
    .filter(([name, cols]) => cols.has("tenantId") && cols.has("id") && IDENT.test(name) && !name.startsWith("_prisma"))
    .map(([name]) => name)
    .sort();
}

async function sourceTables(c: Client): Promise<string[]> {
  const r = await c.query<{ table_name: string; column_name: string }>(
    `SELECT c.table_name, c.column_name FROM information_schema.columns c
       JOIN information_schema.tables t ON t.table_schema = c.table_schema AND t.table_name = c.table_name AND t.table_type = 'BASE TABLE'
      WHERE c.table_schema = 'public' AND c.column_name IN ('id', 'tenantId')`,
  );
  return restorableTables(r.rows);
}

async function liveIds(table: string, ids: string[]): Promise<Set<string>> {
  const found = new Set<string>();
  for (let i = 0; i < ids.length; i += 1000) {
    const chunk = ids.slice(i, i + 1000);
    // The name is one of the backup's own tables (checked against IDENT), never request text.
    const rows = await basePrisma.$queryRawUnsafe<Array<{ id: string }>>(`SELECT id::text AS id FROM ${quote(table)} WHERE id::text = ANY($1::text[])`, chunk);
    for (const r of rows) found.add(r.id);
  }
  return found;
}

/** Step 1: what the backup holds for this workspace that live no longer does. */
export async function tenantRestorePreview(tenantId: string, opts: { tables?: string[]; now?: Date } = {}): Promise<TenantRestorePreview> {
  return withSource(async (src) => {
    const available = await sourceTables(src);
    const wanted = opts.tables?.length ? available.filter((t) => opts.tables!.includes(t)) : available;
    const skipped = (opts.tables ?? []).filter((t) => !available.includes(t));
    const tables: TenantRestoreTable[] = [];
    for (const table of wanted) {
      const q = quote(table);
      const [backupCount, idRows] = await Promise.all([
        src.query<{ n: string }>(`SELECT count(*)::text AS n FROM ${q} WHERE "tenantId" = $1`, [tenantId]),
        src.query<{ id: string }>(`SELECT id::text AS id FROM ${q} WHERE "tenantId" = $1 ORDER BY id LIMIT ${PREVIEW_SCAN_LIMIT + 1}`, [tenantId]),
      ]);
      const inBackup = Number(backupCount.rows[0]?.n ?? 0);
      if (inBackup === 0) continue;
      let inLive = 0;
      try {
        const r = await basePrisma.$queryRawUnsafe<Array<{ n: bigint | number }>>(`SELECT count(*) AS n FROM ${q} WHERE "tenantId" = $1`, tenantId);
        inLive = Number(r[0]?.n ?? 0);
      } catch {
        skipped.push(table); // the table is gone from live (a later migration dropped it)
        continue;
      }
      const truncated = idRows.rows.length > PREVIEW_SCAN_LIMIT;
      const ids = idRows.rows.slice(0, PREVIEW_SCAN_LIMIT).map((r) => r.id);
      const present = await liveIds(table, ids);
      const missing = ids.filter((id) => !present.has(id));
      tables.push({ table, inBackup, inLive, missingInLive: missing.length, sampleMissingIds: missing.slice(0, PREVIEW_SAMPLE), truncated });
    }
    tables.sort((a, b) => b.missingInLive - a.missingInLive || a.table.localeCompare(b.table));
    return { tenantId, checkedAt: (opts.now ?? new Date()).toISOString(), tables, skipped };
  });
}

export type TenantRestoreTarget = { id: string; name: string; slug: string; status: string };

/** OPS-008 console screen: the workspace by id or slug (the operator types the slug to confirm a copy). */
export async function findRestoreTarget(idOrSlug: string): Promise<TenantRestoreTarget | null> {
  const key = idOrSlug.trim();
  if (!key) return null;
  return basePrisma.tenant.findFirst({ where: { OR: [{ id: key }, { slug: key.toLowerCase() }] }, select: { id: true, name: true, slug: true, status: true } });
}

export type CopyTenantRowsResult = { table: string; requested: number; foundInBackup: number; inserted: number; insertedIds: string[]; dryRun: boolean };

/**
 * Step 2: copy the chosen rows of one table back into live. Existing rows are left alone.
 * With `dryRun` nothing is written: `inserted`/`insertedIds` are the backup rows live
 * does not have by id (another unique key in live can still skip a row on the real copy).
 */
export async function copyTenantRows(tenantId: string, table: string, ids: string[], opts: { dryRun?: boolean } = {}): Promise<CopyTenantRowsResult> {
  const unique = [...new Set(ids)];
  if (unique.length === 0 || unique.length > COPY_MAX_IDS) throw new DomainError(400, "validation_error", `Pick between 1 and ${COPY_MAX_IDS} rows.`);
  return withSource(async (src) => {
    const available = await sourceTables(src);
    if (!available.includes(table)) throw new DomainError(400, "restore_table_unknown", "That table can't be restored this way.");
    const q = quote(table);
    const rows = await src.query<{ row: Record<string, unknown> }>(
      `SELECT row_to_json(t) AS row FROM ${q} t WHERE "tenantId" = $1 AND id::text = ANY($2::text[])`,
      [tenantId, unique],
    );
    const dryRun = opts.dryRun === true;
    if (rows.rows.length === 0) return { table, requested: unique.length, foundInBackup: 0, inserted: 0, insertedIds: [], dryRun };
    if (dryRun) {
      const found = rows.rows.map((r) => String(r.row.id));
      const present = await liveIds(table, found);
      const wouldInsert = found.filter((id) => !present.has(id));
      return { table, requested: unique.length, foundInBackup: found.length, inserted: wouldInsert.length, insertedIds: wouldInsert, dryRun };
    }
    const payload = JSON.stringify(rows.rows.map((r) => r.row));
    // json_populate_recordset matches columns by name, so a different column order in the backup is fine.
    const inserted = await basePrisma.$transaction(async (tx) => {
      // Bind the workspace for tables whose row level security is switched on (ARCH-012).
      await tx.$queryRawUnsafe(`SELECT set_config('app.tenant_id', $1, true)`, tenantId);
      return tx.$queryRawUnsafe<Array<{ id: string }>>(
        `INSERT INTO ${q} SELECT * FROM json_populate_recordset(NULL::${q}, $1::json) ON CONFLICT DO NOTHING RETURNING id::text AS id`,
        payload,
      );
    });
    return { table, requested: unique.length, foundInBackup: rows.rows.length, inserted: inserted.length, insertedIds: inserted.map((r) => r.id), dryRun };
  });
}
