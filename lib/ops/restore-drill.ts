import { env } from "@/lib/env";
import { logger } from "@/lib/logger";
import { compareRestoredDatabase, type RestoreComparison } from "@/lib/db/restore-check";

/**
 * OPS-008: the automated half of a restore drill (docs/runbooks/backup-restore.md).
 * The operator downloads the backup and restores it into a scratch database
 * (that needs pg_restore and a database server, so it stays a runbook step),
 * runs `prisma migrate deploy` against it, then sets
 * RESTORE_DRILL_DATABASE_URL on the worker and runs this job from the
 * console. The result says whether the migrations and the key row counts
 * match, i.e. the "migrate status" and "row counts" boxes of the drill record.
 */
export function restoreDrillCheckConfigured(): boolean {
  return Boolean(env.RESTORE_DRILL_DATABASE_URL);
}

export type RestoreDrillCheck = { ran: false; reason: string } | ({ ran: true; ok: boolean; checkedAt: string } & RestoreComparison);

export async function runRestoreDrillCheck(now = new Date()): Promise<RestoreDrillCheck> {
  const url = env.RESTORE_DRILL_DATABASE_URL;
  if (!url) return { ran: false, reason: "RESTORE_DRILL_DATABASE_URL is not set" };
  if (url === env.DATABASE_URL) return { ran: false, reason: "RESTORE_DRILL_DATABASE_URL points at the live database" };
  const result = await compareRestoredDatabase(url);
  const ok = result.migrations.ok && result.rowCounts.ok && result.unbalancedJournals === 0;
  logger.info(
    { ok, migrationsOk: result.migrations.ok, rowCountsOk: result.rowCounts.ok, unbalancedJournals: result.unbalancedJournals, failedTables: result.rowCounts.tables.filter((t) => !t.ok).map((t) => t.table) },
    "restore_drill_check",
  );
  return { ran: true, ok, checkedAt: now.toISOString(), ...result };
}
