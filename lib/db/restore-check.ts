import { Client } from "pg";
import { basePrisma } from "@/lib/db/base-client";

/**
 * OPS-008: the checks of a restore drill that can be automated, run against
 * a scratch database the backup was restored into (docs/runbooks/backup-restore.md).
 * Read-only on both sides: system and migration tables plus exact row counts
 * of a fixed list of key tables. The scratch database URL comes from the
 * environment only (never from a request), and nothing is written to it.
 *
 * Raw SQL is banned on the tenant-scoped client, so this lives in lib/db.
 */

/** Key tables whose counts must survive a restore: tenants, people, stations, money and stock. */
export const DRILL_TABLES = ["Tenant", "TenantUser", "Client", "stations", "tanks", "station_days", "sales_logs", "tank_dippings", "waybills", "journals", "journal_lines", "client_fuel_orders", "client_wallet_ledgers", "fleet_trucks"] as const;

export type MigrationRow = { migration_name: string; finished_at: Date | null; rolled_back_at: Date | null };
export type TableCount = { table: string; live: number | null; restored: number | null; ok: boolean };
export type RestoreComparison = {
  migrations: { ok: boolean; failed: string[]; missing: string[]; liveApplied: number; restoredApplied: number };
  rowCounts: { ok: boolean; tolerance: number; tables: TableCount[] };
  /** Journals on the restored copy whose lines don't balance (must be 0); null when the check could not run. */
  unbalancedJournals: number | null;
};

/** Pure: a restored copy is fine when it has every applied live migration and none failed. */
export function compareMigrations(live: MigrationRow[], restored: MigrationRow[]): RestoreComparison["migrations"] {
  const applied = (r: MigrationRow) => r.finished_at !== null && r.rolled_back_at === null;
  const restoredApplied = new Set(restored.filter(applied).map((r) => r.migration_name));
  const failed = restored.filter((r) => r.finished_at === null && r.rolled_back_at === null).map((r) => r.migration_name);
  const liveNames = live.filter(applied).map((r) => r.migration_name);
  const missing = liveNames.filter((n) => !restoredApplied.has(n));
  return { ok: failed.length === 0 && missing.length === 0, failed, missing, liveApplied: liveNames.length, restoredApplied: restoredApplied.size };
}

/**
 * Pure: the backup is older than the live database, so the restored count may
 * be lower, by at most `tolerance` (a share of the live count), never higher
 * than live plus that share. A table missing on either side fails.
 */
export function compareCount(table: string, live: number | null, restored: number | null, tolerance: number): TableCount {
  if (live === null || restored === null) return { table, live, restored, ok: false };
  const slack = Math.max(5, Math.ceil(live * tolerance));
  return { table, live, restored, ok: restored >= live - slack && restored <= live + slack };
}

const quote = (t: string) => `"${t.replace(/"/g, '""')}"`;

async function liveCount(table: (typeof DRILL_TABLES)[number]): Promise<number | null> {
  try {
    // The name comes from the fixed DRILL_TABLES list above, never from input.
    const r = await basePrisma.$queryRawUnsafe<Array<{ n: bigint | number }>>(`SELECT count(*) AS n FROM ${quote(table)}`);
    return Number(r[0]?.n ?? 0);
  } catch {
    return null;
  }
}

export async function compareRestoredDatabase(scratchUrl: string, opts: { tolerance?: number } = {}): Promise<RestoreComparison> {
  const tolerance = opts.tolerance ?? 0.05;
  const scratch = new Client({ connectionString: scratchUrl, statement_timeout: 120_000, connectionTimeoutMillis: 10_000 });
  await scratch.connect();
  try {
    const restoredCount = async (table: string): Promise<number | null> => {
      try {
        const r = await scratch.query<{ n: string }>(`SELECT count(*)::text AS n FROM ${quote(table)}`);
        return Number(r.rows[0]?.n ?? 0);
      } catch {
        return null;
      }
    };
    const [liveMigrations, restoredMigrations] = await Promise.all([
      basePrisma.$queryRaw<MigrationRow[]>`SELECT migration_name, finished_at, rolled_back_at FROM "_prisma_migrations"`,
      scratch.query<MigrationRow>(`SELECT migration_name, finished_at, rolled_back_at FROM "_prisma_migrations"`).then((r) => r.rows).catch(() => [] as MigrationRow[]),
    ]);
    const tables: TableCount[] = [];
    for (const table of DRILL_TABLES) {
      const [live, restored] = await Promise.all([liveCount(table), restoredCount(table)]);
      tables.push(compareCount(table, live, restored, tolerance));
    }
    const unbalanced = await scratch
      .query<{ n: string }>(`SELECT count(*)::text AS n FROM (SELECT "journalId" FROM journal_lines GROUP BY "journalId" HAVING sum(debit) <> sum(credit)) x`)
      .then((r) => Number(r.rows[0]?.n ?? 0))
      .catch(() => null);
    return {
      migrations: compareMigrations(liveMigrations, restoredMigrations),
      rowCounts: { ok: tables.every((t) => t.ok), tolerance, tables },
      unbalancedJournals: unbalanced,
    };
  } finally {
    await scratch.end().catch(() => undefined);
  }
}
