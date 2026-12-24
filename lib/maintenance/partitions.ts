import { ensureMonthlyPartitions, tableCatalog } from "@/lib/db/partition-catalog";
import { logger } from "@/lib/logger";
import { sendOpsAlert, type OpsAlert } from "@/lib/ops/alerts";

/**
 * DM-010 (`09` §7): monthly partitions for the high-volume append-only
 * tables, added "when a table exceeds ~20M rows or vacuum shows strain"
 * (`14`). Converting a table is a planned, offline step (runbook:
 * docs/runbooks/partitioning.md) because Prisma cannot express partitioned
 * tables and the primary key must include the partition column.
 *
 * What runs today, every night:
 *  - for each table already converted: make sure this month's partition and
 *    the next PARTITION_MONTHS_AHEAD exist (SQL opstrack_ensure_monthly_partitions);
 *  - for each table not converted yet: estimate its size and, once it passes
 *    the threshold, tell on-call (weekly, P3) that it is time to convert.
 */
export const PARTITION_MONTHS_AHEAD = 3;
export const PARTITION_ROW_THRESHOLD = 20_000_000;

/** The candidates from `09` §7, with the column each would be partitioned on. */
export const PARTITION_CANDIDATES: ReadonlyArray<{ table: string; label: string; key: string | null; note?: string }> = [
  { table: "journal_lines", label: "Journal lines", key: null, note: "Needs the journal's entry date copied onto each line before it can be partitioned (journal_lines has no date column)." },
  { table: "stock_movements", label: "Stock movements", key: "recordedAt" },
  { table: "ActivityLog", label: "Audit log", key: "createdAt", note: "The audit_immutable triggers must be recreated on the partitioned table." },
  { table: "OutboxEvent", label: "Outbox events", key: "occurredAt" },
  { table: "notification_deliveries", label: "Notification deliveries", key: "createdAt", note: "Has a composite tenant foreign key and row level security; both move to the partitioned table." },
  { table: "AiInteraction", label: "AI interactions", key: "createdAt", note: "Has row level security; the policy moves to the partitioned table." },
];

export type PartitionTableStatus = {
  table: string;
  label: string;
  key: string | null;
  note: string | null;
  exists: boolean;
  partitioned: boolean;
  /** Planner estimate (pg_class.reltuples); -1 → never analysed. */
  estimatedRows: number;
  totalBytes: number;
  partitions: number;
  /** Newest partition upper bound text, e.g. "FOR VALUES FROM ('2027-03-01') TO ('2027-04-01')". */
  newestBound: string | null;
  overThreshold: boolean;
};

/** Pure: is it time to convert this table? */
export function needsPartitioning(t: { partitioned: boolean; estimatedRows: number }, threshold = PARTITION_ROW_THRESHOLD): boolean {
  return !t.partitioned && t.estimatedRows >= threshold;
}

export async function partitionStatus(): Promise<PartitionTableStatus[]> {
  const names = PARTITION_CANDIDATES.map((c) => c.table);
  const rows = await tableCatalog(names);
  const byName = new Map(rows.map((r) => [r.relname, r]));
  return PARTITION_CANDIDATES.map((c) => {
    const r = byName.get(c.table);
    const partitioned = r?.relkind === "p";
    // A partitioned parent has no rows of its own: sum is not needed for the threshold (it is already converted).
    const estimatedRows = r ? Math.round(Number(r.reltuples)) : 0;
    return {
      table: c.table, label: c.label, key: c.key, note: c.note ?? null,
      exists: !!r, partitioned,
      estimatedRows,
      totalBytes: r ? Number(r.total_bytes) : 0,
      partitions: r ? Number(r.partitions) : 0,
      newestBound: r?.newest_bound ?? null,
      overThreshold: needsPartitioning({ partitioned, estimatedRows }),
    };
  });
}

/** The nightly job. Idempotent: creating a partition that exists is skipped by the SQL function. */
export async function runPartitionMaintenance(now = new Date(), alert: (a: OpsAlert) => Promise<boolean> = sendOpsAlert) {
  const status = await partitionStatus();
  let created = 0;
  for (const t of status.filter((s) => s.partitioned)) {
    created += await ensureMonthlyPartitions(t.table, PARTITION_MONTHS_AHEAD);
  }
  const due = status.filter((s) => s.overThreshold);
  // Weekly reminder (Mondays) while a table waits for conversion, so the channel isn't flooded.
  if (due.length && now.getUTCDay() === 1) {
    await alert({
      title: "OpsTrack: tables ready for monthly partitioning",
      message: [
        ...due.map((d) => `${d.table}: about ${d.estimatedRows.toLocaleString("en")} rows`),
        "Runbook: docs/runbooks/partitioning.md",
      ].join("\n"),
      priority: "P3",
      tags: ["database"],
    });
  }
  if (created) logger.info({ created }, "partitions_created");
  return { partitioned: status.filter((s) => s.partitioned).length, created, dueForConversion: due.map((d) => d.table) };
}
