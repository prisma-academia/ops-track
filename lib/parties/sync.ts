import { prisma } from "@/lib/db/client";
import { logger } from "@/lib/logger";
import { backfillParties, unlinkedDrafts } from "./backfill";

/**
 * DM-004: the nightly "parties-sync" job. Until every create path writes a
 * party (dual-write), new customers, clients, organizations, suppliers and
 * transporters get theirs here, across every live workspace. Each workspace
 * is its own step: the backfill skips rows already linked, so a run that
 * stops half-way simply carries on next night (the links are the
 * checkpoint), and one workspace failing does not stop the others.
 *
 * The report is the reconciliation: per workspace, how many records still
 * have no party after the run (should be 0), plus the failures.
 * Platform context (the job runner binds it).
 */
export type PartySyncReport = {
  tenants: number;
  created: number;
  skipped: number;
  failed: { tenantId: string; error: string }[];
  /** Workspaces where records are still unlinked after the run. */
  unreconciled: { tenantId: string; unlinked: number }[];
};

const BATCH = 200;

export async function syncAllParties(): Promise<PartySyncReport> {
  const report: PartySyncReport = { tenants: 0, created: 0, skipped: 0, failed: [], unreconciled: [] };
  let cursor: string | undefined;
  for (;;) {
    const tenants = await prisma.tenant.findMany({
      where: { status: { in: ["ACTIVE", "SUSPENDED"] } },
      orderBy: { id: "asc" },
      take: BATCH,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      select: { id: true },
    });
    if (!tenants.length) break;
    for (const t of tenants) {
      report.tenants += 1;
      try {
        const r = await backfillParties(t.id, { dryRun: false });
        report.created += r.created;
        report.skipped += r.skipped;
        const left = (await unlinkedDrafts(t.id)).length;
        if (left > 0) report.unreconciled.push({ tenantId: t.id, unlinked: left });
      } catch (err) {
        logger.warn({ err, tenantId: t.id }, "parties_sync_failed");
        report.failed.push({ tenantId: t.id, error: err instanceof Error ? err.message.slice(0, 200) : "failed" });
      }
    }
    if (tenants.length < BATCH) break;
    cursor = tenants[tenants.length - 1].id;
  }
  return report;
}
