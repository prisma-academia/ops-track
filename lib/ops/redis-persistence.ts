import Redis from "ioredis";
import { env } from "@/lib/env";
import { sendOpsAlert } from "@/lib/ops/alerts";

/**
 * OPS-008 (`15` §12 row 2): the queue Redis must keep its data on disk (AOF,
 * plus the Dokploy volume backup) so a restart doesn't lose the waiting jobs.
 * The worker's daily `redis-persistence` job reads `INFO persistence` from
 * the queue Redis (QUEUE_REDIS_URL, else REDIS_URL) and alerts (P2) when
 * nothing is written to disk, the last write failed, or the last snapshot is
 * too old while AOF is off. Read only: it never changes the Redis config.
 */

export const REDIS_SNAPSHOT_MAX_AGE_HOURS = 26;

export type RedisPersistenceStatus = "ok" | "no_persistence" | "write_failing" | "stale_snapshot" | "loading" | "error" | "unconfigured";

export type RedisPersistence = {
  status: RedisPersistenceStatus;
  checkedAt: string;
  target: "queue" | "shared" | null;
  aofEnabled: boolean | null;
  lastSaveAt: string | null;
  snapshotAgeHours: number | null;
  /** Snapshot rules from CONFIG GET save; null when the server refuses CONFIG (managed Redis). */
  saveRules: string | null;
  problems: string[];
  error: string | null;
};

/** Pure: the `key:value` lines of an INFO section. */
export function parseInfo(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    if (!line || line.startsWith("#")) continue;
    const i = line.indexOf(":");
    if (i > 0) out[line.slice(0, i)] = line.slice(i + 1).trim();
  }
  return out;
}

/** Pure: judge `INFO persistence` (and the snapshot rules, when known). */
export function assessRedisPersistence(
  info: Record<string, string>,
  saveRules: string | null,
  now: Date,
  maxAgeHours = REDIS_SNAPSHOT_MAX_AGE_HOURS,
): Pick<RedisPersistence, "status" | "aofEnabled" | "lastSaveAt" | "snapshotAgeHours" | "problems"> {
  const aofEnabled = info.aof_enabled === "1";
  const lastSave = Number(info.rdb_last_save_time);
  const lastSaveAt = Number.isFinite(lastSave) && lastSave > 0 ? new Date(lastSave * 1000) : null;
  const snapshotAgeHours = lastSaveAt ? Math.round(((now.getTime() - lastSaveAt.getTime()) / 3_600_000) * 10) / 10 : null;
  const problems: string[] = [];
  const base = { aofEnabled, lastSaveAt: lastSaveAt?.toISOString() ?? null, snapshotAgeHours };

  if (info.loading === "1") return { ...base, status: "loading", problems: ["Redis is still loading its data from disk."] };
  if (info.rdb_last_bgsave_status && info.rdb_last_bgsave_status !== "ok") problems.push("The last snapshot (BGSAVE) failed.");
  if (aofEnabled && info.aof_last_write_status && info.aof_last_write_status !== "ok") problems.push("The last append-only file write failed.");
  if (aofEnabled && info.aof_last_bgrewrite_status && info.aof_last_bgrewrite_status !== "ok") problems.push("The last append-only file rewrite failed.");
  if (problems.length) return { ...base, status: "write_failing", problems };

  const snapshotsOff = saveRules !== null && saveRules.trim() === "";
  if (!aofEnabled && snapshotsOff) return { ...base, status: "no_persistence", problems: ["Neither AOF nor snapshots are on: a restart loses every waiting job."] };
  if (!aofEnabled) {
    problems.push("AOF is off; `15` §12 asks for AOF on the queue Redis.");
    if (snapshotAgeHours !== null && snapshotAgeHours > maxAgeHours) {
      problems.push(`The last snapshot is ${snapshotAgeHours} h old (limit ${maxAgeHours} h).`);
      return { ...base, status: "stale_snapshot", problems };
    }
  }
  return { ...base, status: "ok", problems };
}

function target(): { url: string; target: "queue" | "shared" } | null {
  if (env.QUEUE_REDIS_URL) return { url: env.QUEUE_REDIS_URL, target: "queue" };
  if (env.REDIS_URL) return { url: env.REDIS_URL, target: "shared" };
  return null;
}

export function redisPersistenceCheckConfigured(): boolean {
  return target() !== null;
}

export type RedisReader = { info: () => Promise<string>; saveRules: () => Promise<string | null>; close: () => Promise<void> };

function connect(url: string): RedisReader {
  const r = new Redis(url, { lazyConnect: true, maxRetriesPerRequest: 1, connectTimeout: 3000, enableOfflineQueue: true, retryStrategy: () => null });
  r.on("error", () => {});
  return {
    info: () => r.info("persistence"),
    saveRules: async () => {
      try {
        const res = (await r.config("GET", "save")) as unknown as string[];
        return Array.isArray(res) && res.length >= 2 ? String(res[1]) : null;
      } catch {
        return null; // managed Redis often disables CONFIG
      }
    },
    close: async () => {
      r.disconnect();
    },
  };
}

export async function redisPersistence(now = new Date(), reader?: RedisReader): Promise<RedisPersistence> {
  const t = target();
  const base = { checkedAt: now.toISOString(), target: t?.target ?? null, saveRules: null as string | null, error: null as string | null };
  if (!t && !reader) return { ...base, status: "unconfigured", aofEnabled: null, lastSaveAt: null, snapshotAgeHours: null, problems: [] };
  const r = reader ?? connect(t!.url);
  try {
    const [info, saveRules] = [parseInfo(await r.info()), await r.saveRules()];
    return { ...base, saveRules, error: null, ...assessRedisPersistence(info, saveRules, now) };
  } catch (err) {
    const e = err as { name?: string; message?: string };
    return { ...base, status: "error", aofEnabled: null, lastSaveAt: null, snapshotAgeHours: null, problems: ["The queue Redis could not be read."], error: `${e.name ?? "Error"}: ${String(e.message ?? err).slice(0, 300)}` };
  } finally {
    await r.close().catch(() => {});
  }
}

/**
 * The worker's daily job: alert (P2) when the queue Redis would lose jobs on
 * a restart, and fail the job so the Operations console shows it red too.
 * "AOF is off" with fresh snapshots is reported in the result but not alerted.
 */
export async function runRedisPersistenceCheck(now = new Date(), reader?: RedisReader, alert = sendOpsAlert): Promise<RedisPersistence> {
  const p = await redisPersistence(now, reader);
  if (p.status === "ok" || p.status === "unconfigured" || p.status === "loading") return p;
  await alert({
    title: "OpsTrack: queue Redis persistence check failed",
    message: [...p.problems, p.error ?? "", `Target: ${p.target === "queue" ? "QUEUE_REDIS_URL" : "REDIS_URL"}.`, "Runbook: docs/runbooks/backup-restore.md"].filter(Boolean).join("\n"),
    priority: "P2",
    tags: ["backup", "redis"],
    dedupeKey: `redis-persistence:${p.status}`,
  });
  throw new Error(`redis_persistence_${p.status}: ${p.problems[0] ?? p.error ?? ""}`);
}
