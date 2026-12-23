import { S3Client, ListObjectsV2Command, type ListObjectsV2CommandOutput } from "@aws-sdk/client-s3";
import { z } from "zod";
import { env } from "@/lib/env";
import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { sendOpsAlert } from "@/lib/ops/alerts";

/**
 * OPS-008: database backups (`15` §12). Dokploy takes the backups and writes
 * them to the backup bucket; the app never runs pg_dump itself (OPS-013).
 * This module (1) checks the newest backup object is recent and non-empty,
 * alerting the on-call channel when it is not, and (2) keeps the log of
 * restore drills with their measured RTO. Runbook: docs/runbooks/backup-restore.md.
 */

/** Quarterly drills (`15` §12); a drill is "due" once the last passing one is older than this. */
export const DRILL_INTERVAL_DAYS = 92;
/** Stop listing after this many pages (1,000 keys each); the prefix should hold one env's backups. */
const MAX_LIST_PAGES = 50;

export type BackupObject = { key: string; size: number; lastModified: Date };
export type FreshnessStatus = "fresh" | "stale" | "too_small" | "missing" | "error" | "unconfigured";
export type BackupFreshness = {
  status: FreshnessStatus;
  checkedAt: string;
  bucket: string | null;
  prefix: string;
  maxAgeHours: number;
  minBytes: number;
  latest: { key: string; size: number; takenAt: string; ageHours: number } | null;
  objectsSeen: number;
  error: string | null;
};

export function backupCheckConfigured(): boolean {
  const keys = Boolean((env.BACKUP_S3_ACCESS_KEY_ID ?? env.S3_ACCESS_KEY_ID) && (env.BACKUP_S3_SECRET_ACCESS_KEY ?? env.S3_SECRET_ACCESS_KEY));
  const where = Boolean(env.BACKUP_S3_ENDPOINT ?? env.BACKUP_S3_REGION ?? env.S3_ENDPOINT ?? env.S3_REGION);
  return Boolean(env.BACKUP_S3_BUCKET && keys && where);
}

let client: S3Client | null = null;
function backupClient(): S3Client {
  if (!client) {
    const endpoint = env.BACKUP_S3_ENDPOINT ?? env.S3_ENDPOINT;
    client = new S3Client({
      region: env.BACKUP_S3_REGION ?? env.S3_REGION ?? "us-east-1",
      ...(endpoint ? { endpoint, forcePathStyle: env.S3_FORCE_PATH_STYLE !== false } : {}),
      credentials: {
        accessKeyId: (env.BACKUP_S3_ACCESS_KEY_ID ?? env.S3_ACCESS_KEY_ID)!,
        secretAccessKey: (env.BACKUP_S3_SECRET_ACCESS_KEY ?? env.S3_SECRET_ACCESS_KEY)!,
      },
    });
  }
  return client;
}

export type ListPage = (continuationToken?: string) => Promise<Pick<ListObjectsV2CommandOutput, "Contents" | "IsTruncated" | "NextContinuationToken">>;

const s3ListPage: ListPage = (token) =>
  backupClient().send(new ListObjectsV2Command({ Bucket: env.BACKUP_S3_BUCKET!, Prefix: env.BACKUP_S3_PREFIX || undefined, ContinuationToken: token }));

/** The newest object under the prefix (folder markers ignored), and how many objects were seen. */
export async function findLatestBackup(listPage: ListPage = s3ListPage): Promise<{ latest: BackupObject | null; seen: number }> {
  let latest: BackupObject | null = null;
  let seen = 0;
  let token: string | undefined;
  for (let page = 0; page < MAX_LIST_PAGES; page++) {
    const out = await listPage(token);
    for (const o of out.Contents ?? []) {
      if (!o.Key || o.Key.endsWith("/") || !o.LastModified) continue;
      seen++;
      if (!latest || o.LastModified > latest.lastModified) latest = { key: o.Key, size: o.Size ?? 0, lastModified: o.LastModified };
    }
    if (!out.IsTruncated || !out.NextContinuationToken) break;
    token = out.NextContinuationToken;
  }
  return { latest, seen };
}

/** Pure: how fresh the newest backup is. */
export function assessFreshness(latest: BackupObject | null, now: Date, opts: { maxAgeHours: number; minBytes: number }): FreshnessStatus {
  if (!latest) return "missing";
  if ((now.getTime() - latest.lastModified.getTime()) / 3_600_000 > opts.maxAgeHours) return "stale";
  if (latest.size < opts.minBytes) return "too_small";
  return "fresh";
}

export async function backupFreshness(now = new Date(), listPage?: ListPage): Promise<BackupFreshness> {
  const base = {
    checkedAt: now.toISOString(),
    bucket: env.BACKUP_S3_BUCKET ?? null,
    prefix: env.BACKUP_S3_PREFIX,
    maxAgeHours: env.BACKUP_MAX_AGE_HOURS,
    minBytes: env.BACKUP_MIN_BYTES,
  };
  if (!listPage && !backupCheckConfigured()) return { ...base, status: "unconfigured", latest: null, objectsSeen: 0, error: null };
  try {
    const { latest, seen } = await findLatestBackup(listPage);
    return {
      ...base,
      status: assessFreshness(latest, now, base),
      latest: latest
        ? { key: latest.key, size: latest.size, takenAt: latest.lastModified.toISOString(), ageHours: Math.round(((now.getTime() - latest.lastModified.getTime()) / 3_600_000) * 10) / 10 }
        : null,
      objectsSeen: seen,
      error: null,
    };
  } catch (err) {
    // Names only: never echo credentials or full SDK payloads.
    const e = err as { name?: string; message?: string };
    return { ...base, status: "error", latest: null, objectsSeen: 0, error: `${e.name ?? "Error"}: ${String(e.message ?? err).slice(0, 300)}` };
  }
}

const PROBLEM: Record<Exclude<FreshnessStatus, "fresh" | "unconfigured">, string> = {
  stale: "The newest database backup is older than allowed.",
  too_small: "The newest database backup is suspiciously small (empty or failed dump).",
  missing: "No database backup was found in the backup bucket.",
  error: "The backup bucket could not be listed.",
};

/**
 * The worker's daily job: check, alert (P1) when not fresh, and fail the job
 * so the Operations console shows it red too.
 */
export async function runBackupFreshnessCheck(now = new Date(), listPage?: ListPage, alert = sendOpsAlert): Promise<BackupFreshness> {
  const f = await backupFreshness(now, listPage);
  if (f.status === "fresh" || f.status === "unconfigured") return f;
  const detail = [
    PROBLEM[f.status],
    `Bucket ${f.bucket ?? "?"}${f.prefix ? ` / ${f.prefix}` : ""}.`,
    f.latest ? `Newest: ${f.latest.key} (${f.latest.size} bytes, ${f.latest.ageHours} h old; limit ${f.maxAgeHours} h).` : "",
    f.error ?? "",
    "Runbook: docs/runbooks/backup-restore.md",
  ].filter(Boolean).join("\n");
  await alert({ title: "OpsTrack: database backup check failed", message: detail, priority: "P1", tags: ["backup"] });
  throw new Error(`backup_${f.status}: ${PROBLEM[f.status]}`);
}

// ---------------------------------------------------------------- drills

export const RestoreDrillInput = z
  .object({
    environment: z.enum(["production", "staging"]),
    backupKey: z.string().trim().min(1).max(500),
    backupTakenAt: z.coerce.date().nullable().optional(),
    startedAt: z.coerce.date(),
    finishedAt: z.coerce.date(),
    migrateStatusOk: z.boolean(),
    smokeOk: z.boolean(),
    rowCountsOk: z.boolean(),
    notes: z.string().trim().max(2000).nullable().optional(),
  })
  .strict();
export type RestoreDrillInput = z.infer<typeof RestoreDrillInput>;

export function rtoMinutes(startedAt: Date, finishedAt: Date): number {
  return Math.max(1, Math.round((finishedAt.getTime() - startedAt.getTime()) / 60_000));
}

export async function recordRestoreDrill(input: RestoreDrillInput, recordedById: string, now = new Date()) {
  if (input.finishedAt <= input.startedAt) throw new DomainError(400, "validation_error", "The finish time must be after the start time.");
  if (input.finishedAt.getTime() > now.getTime() + 5 * 60_000) throw new DomainError(400, "validation_error", "The finish time is in the future.");
  if (input.finishedAt.getTime() - input.startedAt.getTime() > 7 * 86_400_000) throw new DomainError(400, "validation_error", "A drill longer than 7 days is not a drill; check the times.");
  if (input.backupTakenAt && input.backupTakenAt > input.startedAt) throw new DomainError(400, "validation_error", "The backup must have been taken before the restore started.");
  return prisma.restoreDrill.create({
    data: {
      environment: input.environment,
      backupKey: input.backupKey,
      backupTakenAt: input.backupTakenAt ?? null,
      startedAt: input.startedAt,
      finishedAt: input.finishedAt,
      rtoMinutes: rtoMinutes(input.startedAt, input.finishedAt),
      migrateStatusOk: input.migrateStatusOk,
      smokeOk: input.smokeOk,
      rowCountsOk: input.rowCountsOk,
      passed: input.migrateStatusOk && input.smokeOk && input.rowCountsOk,
      notes: input.notes || null,
      recordedById,
    },
  });
}

/** Freshness, the drill log and whether a drill is due, for the console. */
export async function backupsOverview(now = new Date()) {
  const [freshness, drills] = await Promise.all([
    backupFreshness(now),
    prisma.restoreDrill.findMany({ orderBy: { startedAt: "desc" }, take: 20 }),
  ]);
  const staff = await prisma.platformUser.findMany({ where: { id: { in: [...new Set(drills.map((d) => d.recordedById))] } }, select: { id: true, email: true } });
  const emailOf = new Map(staff.map((s) => [s.id, s.email]));
  const lastPassed = drills.find((d) => d.passed && d.environment === "production") ?? null;
  const drillDueAt = lastPassed ? new Date(lastPassed.finishedAt.getTime() + DRILL_INTERVAL_DAYS * 86_400_000) : null;
  return {
    freshness,
    drills: drills.map((d) => ({ ...d, recordedBy: emailOf.get(d.recordedById) ?? null })),
    lastPassedDrill: lastPassed,
    drillDueAt: drillDueAt?.toISOString() ?? null,
    drillOverdue: !drillDueAt || drillDueAt <= now,
    targetRtoMinutes: 120,
  };
}
