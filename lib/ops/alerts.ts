import { env } from "@/lib/env";
import { logger } from "@/lib/logger";
import { getRedis } from "@/lib/redis/client";

/**
 * Ops alerts to the on-call channel (`15` §14). ntfy over plain HTTP, set by
 * env vars only (NTFY_URL + NTFY_TOPIC, optional NTFY_TOKEN). Never throws:
 * a failed alert is logged, and the caller's own failure still shows in the
 * console. Alerts must not carry PII or secrets.
 */
export type OpsAlert = {
  title: string;
  message: string;
  /** P1 pages (ntfy "urgent"), P2 goes to chat ("high"), P3 is a digest item ("default"). */
  priority: "P1" | "P2" | "P3";
  tags?: string[];
  /**
   * OPS-008 (15 §14): repeats of the same alert inside the priority's window
   * are dropped. Defaults to priority + title; pass a narrower key (e.g. the
   * failing job's name) to tell apart alerts sharing a title, or `false` to
   * always send.
   */
  dedupeKey?: string | false;
};

/** How long a repeat of the same alert is held back. */
export const ALERT_DEDUPE_WINDOW_MS = { P1: 15 * 60_000, P2: 30 * 60_000, P3: 6 * 60 * 60_000 } as const;
/** At most this many alerts per window across the deployment; the rest are counted and reported with the next one sent. */
export const ALERT_RATE = { max: 20, windowMs: 10 * 60_000 } as const;

type Gate = { send: true; suppressedBefore: number } | { send: false; reason: "duplicate" | "rate_limited" };

const local = { seen: new Map<string, number>(), bucket: 0, count: 0, suppressed: 0 };

/** The in-process fallback when Redis is not configured or not answering. */
function localGate(key: string | null, windowMs: number, now: number): Gate {
  if (key) {
    const until = local.seen.get(key);
    if (until && until > now) return { send: false, reason: "duplicate" };
  }
  const bucket = Math.floor(now / ALERT_RATE.windowMs);
  if (bucket !== local.bucket) Object.assign(local, { bucket, count: 0 });
  if (local.count >= ALERT_RATE.max) {
    local.suppressed += 1;
    return { send: false, reason: "rate_limited" };
  }
  local.count += 1;
  if (key) {
    local.seen.set(key, now + windowMs);
    if (local.seen.size > 500) for (const [k, t] of local.seen) if (t <= now) local.seen.delete(k);
  }
  const suppressedBefore = local.suppressed;
  local.suppressed = 0;
  return { send: true, suppressedBefore };
}

/** Dedupe and rate limit shared by every process through Redis (SET NX + a counter per window). */
async function gate(alert: OpsAlert, now: number): Promise<Gate> {
  const windowMs = ALERT_DEDUPE_WINDOW_MS[alert.priority];
  const key = alert.dedupeKey === false ? null : `${alert.priority}:${(alert.dedupeKey ?? alert.title).slice(0, 200)}`;
  const redis = getRedis();
  if (!redis) return localGate(key, windowMs, now);
  try {
    if (key) {
      const first = await redis.set(`ops-alert:dedupe:${key}`, "1", "PX", windowMs, "NX");
      if (first !== "OK") return { send: false, reason: "duplicate" };
    }
    const bucketKey = `ops-alert:rate:${Math.floor(now / ALERT_RATE.windowMs)}`;
    const count = await redis.incr(bucketKey);
    if (count === 1) await redis.pexpire(bucketKey, ALERT_RATE.windowMs * 2);
    if (count > ALERT_RATE.max) {
      await redis.incr("ops-alert:suppressed");
      return { send: false, reason: "rate_limited" };
    }
    const suppressed = Number((await redis.getdel("ops-alert:suppressed")) ?? 0);
    return { send: true, suppressedBefore: Number.isFinite(suppressed) ? suppressed : 0 };
  } catch {
    return localGate(key, windowMs, now);
  }
}

const NTFY_PRIORITY = { P1: "urgent", P2: "high", P3: "default" } as const;

export function opsAlertsConfigured(): boolean {
  return Boolean(env.NTFY_URL && env.NTFY_TOPIC);
}

/**
 * Sends the alert unless it repeats one sent inside its window or the
 * deployment is over its alert rate (OPS-008). An alert that passed the gate
 * but could not be delivered (ntfy down, a network error) is queued, and the
 * worker's `ops-alert-retry` job sends it again, so a P1 raised while the
 * alert channel blinks is late rather than lost. Returns whether it went out now.
 */
export async function sendOpsAlert(alert: OpsAlert, fetchImpl: typeof fetch = fetch, now = Date.now()): Promise<boolean> {
  if (!opsAlertsConfigured()) {
    logger.warn({ alert: alert.title, priority: alert.priority }, "ops_alert_not_configured");
    return false;
  }
  const decision = await gate(alert, now);
  if (!decision.send) {
    logger.info({ alert: alert.title, priority: alert.priority, reason: decision.reason }, "ops_alert_suppressed");
    return false;
  }
  const body = decision.suppressedBefore > 0 ? `${alert.message}\n\n(${decision.suppressedBefore} other alert${decision.suppressedBefore === 1 ? " was" : "s were"} held back by the alert rate limit; see the logs.)` : alert.message;
  if (await deliver(alert, body, fetchImpl)) return true;
  await enqueue({ title: alert.title, priority: alert.priority, tags: alert.tags ?? [], body, attempts: 1, firstFailedAt: now });
  return false;
}

/** POST one alert to ntfy. Never throws. */
async function deliver(alert: Pick<OpsAlert, "title" | "priority" | "tags">, body: string, fetchImpl: typeof fetch): Promise<boolean> {
  const url = `${env.NTFY_URL!.replace(/\/$/, "")}/${encodeURIComponent(env.NTFY_TOPIC!)}`;
  const headers: Record<string, string> = {
    // ntfy reads the title from a header; keep it to plain ASCII.
    Title: alert.title.replace(/[^\x20-\x7e]/g, "").slice(0, 200),
    Priority: NTFY_PRIORITY[alert.priority],
    Tags: ["opstrack", alert.priority.toLowerCase(), ...(alert.tags ?? [])].join(","),
  };
  if (env.NTFY_TOKEN) headers.Authorization = `Bearer ${env.NTFY_TOKEN}`;
  try {
    const res = await fetchImpl(url, { method: "POST", headers, body: body.slice(0, 4000), signal: AbortSignal.timeout(10_000) });
    if (!res.ok) {
      logger.error({ status: res.status, alert: alert.title }, "ops_alert_failed");
      return false;
    }
    return true;
  } catch (err) {
    logger.error({ err, alert: alert.title }, "ops_alert_failed");
    return false;
  }
}

// ---------------------------------------------------------------- queue

/**
 * OPS-008 (15 §14): alerts that could not be delivered wait here. Redis list
 * when Redis is configured (shared by the web and worker processes), else an
 * in-process list. Bounded to `ALERT_QUEUE.max`: when the channel is down
 * for long, the oldest waiting alerts are trimmed first.
 */
export type QueuedAlert = { title: string; priority: OpsAlert["priority"]; tags: string[]; body: string; attempts: number; firstFailedAt: number };

export const ALERT_QUEUE = { key: "ops-alert:queue", max: 200, maxAttempts: 6, drainBatch: 25, maxAgeMs: 24 * 60 * 60_000 } as const;

const localQueue: QueuedAlert[] = [];

async function enqueue(item: QueuedAlert): Promise<void> {
  const redis = getRedis();
  if (redis) {
    try {
      await redis.lpush(ALERT_QUEUE.key, JSON.stringify(item));
      await redis.ltrim(ALERT_QUEUE.key, 0, ALERT_QUEUE.max - 1);
      logger.warn({ alert: item.title, attempts: item.attempts }, "ops_alert_queued");
      return;
    } catch (err) {
      logger.warn({ err, alert: item.title }, "ops_alert_queue_redis_failed");
    }
  }
  localQueue.unshift(item);
  if (localQueue.length > ALERT_QUEUE.max) {
    const dropped = localQueue.splice(ALERT_QUEUE.max);
    for (const d of dropped) logger.error({ alert: d.title, priority: d.priority }, "ops_alert_dropped");
  }
  logger.warn({ alert: item.title, attempts: item.attempts }, "ops_alert_queued");
}

async function dequeue(): Promise<QueuedAlert | null> {
  const redis = getRedis();
  if (redis) {
    try {
      const raw = await redis.rpop(ALERT_QUEUE.key);
      if (raw) {
        try {
          return JSON.parse(raw) as QueuedAlert;
        } catch {
          logger.error({}, "ops_alert_queue_bad_item");
          return dequeue();
        }
      }
    } catch (err) {
      logger.warn({ err }, "ops_alert_queue_redis_failed");
    }
  }
  return localQueue.pop() ?? null;
}

/** How many alerts are waiting (Redis and this process). */
export async function queuedAlertCount(): Promise<number> {
  const redis = getRedis();
  let shared = 0;
  if (redis) {
    try {
      shared = await redis.llen(ALERT_QUEUE.key);
    } catch {
      shared = 0;
    }
  }
  return shared + localQueue.length;
}

/**
 * The worker's `ops-alert-retry` job: send waiting alerts again, oldest
 * first. One that fails again goes back with one more attempt; after
 * `maxAttempts`, or once a day old, it is dropped and logged as
 * `ops_alert_dropped` (the log shipper still carries it). Stops at the
 * first failure of a batch so a dead channel is not hammered.
 */
export async function drainOpsAlertQueue(fetchImpl: typeof fetch = fetch, now = Date.now()): Promise<{ sent: number; requeued: number; dropped: number; waiting: number }> {
  const out = { sent: 0, requeued: 0, dropped: 0, waiting: 0 };
  if (!opsAlertsConfigured()) return { ...out, waiting: await queuedAlertCount() };
  for (let i = 0; i < ALERT_QUEUE.drainBatch; i++) {
    const item = await dequeue();
    if (!item) break;
    if (now - item.firstFailedAt > ALERT_QUEUE.maxAgeMs) {
      logger.error({ alert: item.title, priority: item.priority, attempts: item.attempts }, "ops_alert_dropped");
      out.dropped++;
      continue;
    }
    const late = `${item.body}\n\n(Delayed: first attempt ${new Date(item.firstFailedAt).toISOString()}, the alert channel was not reachable.)`;
    if (await deliver(item, late.slice(0, 4000), fetchImpl)) {
      out.sent++;
      continue;
    }
    if (item.attempts + 1 >= ALERT_QUEUE.maxAttempts) {
      logger.error({ alert: item.title, priority: item.priority, attempts: item.attempts + 1 }, "ops_alert_dropped");
      out.dropped++;
    } else {
      await enqueue({ ...item, attempts: item.attempts + 1 });
      out.requeued++;
    }
    break;
  }
  out.waiting = await queuedAlertCount();
  return out;
}
