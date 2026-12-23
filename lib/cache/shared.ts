import { randomUUID } from "node:crypto";
import type Redis from "ioredis";
import { getRedis, redisPrefix } from "@/lib/redis/client";
import { createTtlCache } from "./ttl";

/**
 * ARCH-010: a two-tier cache shared by every web and worker process.
 *
 *  - L1: the in-process TTL cache (lib/cache/ttl.ts), short-lived.
 *  - L2: the shared Redis (OPS-010), keys `cache:<name>:<key>` under the
 *    OpsTrack prefix, longer-lived.
 *
 * `invalidate()` clears L1 here, deletes the Redis copy and publishes the key
 * on one channel, so every other process drops its L1 copy at once (before,
 * another instance could serve a stale tenant for up to the L1 TTL, and a
 * change made by the worker never reached the web processes at all).
 *
 * Fail-soft: without REDIS_URL, or while Redis is slow or down, it behaves as
 * the L1 cache alone (reads go to the loader). Two races are closed:
 *  - a load that started before an invalidation never repopulates L1;
 *  - nor Redis: invalidation leaves a short tombstone, and the write-back
 *    is skipped while it exists (one Lua call, so it can't interleave).
 *
 * Values must be JSON-safe; Date values survive the round trip.
 * Use only for data that can be read slightly stale, and say so where used.
 */

const REDIS_TIMEOUT_MS = 250;
const TOMBSTONE_SEC = 10;
const ORIGIN = randomUUID();

type Local = { delete(key: string): void; clear(): void };
type Registry = { caches: Map<string, Local>; subscriber: Redis | null | undefined };

// One registry per process, kept across hot reloads in development.
const g = globalThis as unknown as { __opsSharedCache?: Registry };
const registry: Registry = (g.__opsSharedCache ??= { caches: new Map(), subscriber: undefined });

const channel = () => `${redisPrefix()}cache:invalidate`;
const redisKey = (name: string, key: string) => `cache:${name}:${key}`;
const tombKey = (name: string, key: string) => `cache-inv:${name}:${key}`;

export function encodeCacheValue(value: unknown): string {
  return JSON.stringify(value, function (this: Record<string, unknown>, k, v) {
    const raw = this[k];
    return raw instanceof Date ? { $date: raw.toISOString() } : v;
  });
}

export function decodeCacheValue<V>(text: string): V {
  return JSON.parse(text, (_k, v) => {
    if (v && typeof v === "object" && !Array.isArray(v) && Object.keys(v).length === 1 && typeof (v as { $date?: unknown }).$date === "string") {
      return new Date((v as { $date: string }).$date);
    }
    return v;
  }) as V;
}

function withTimeout<T>(p: Promise<T>): Promise<T> {
  return Promise.race([p, new Promise<never>((_, reject) => setTimeout(() => reject(new Error("redis_timeout")), REDIS_TIMEOUT_MS))]);
}

/** Listen for invalidations from other processes (once per process). */
function ensureSubscriber() {
  if (registry.subscriber !== undefined) return;
  const redis = getRedis();
  if (!redis) {
    registry.subscriber = null;
    return;
  }
  // A dedicated connection: a subscribed connection can't run other commands.
  const sub = redis.duplicate({ enableOfflineQueue: true, maxRetriesPerRequest: null });
  registry.subscriber = sub;
  sub.on("error", () => {
    // Reconnects on its own; until then L1 entries expire on their TTL.
  });
  sub.subscribe(channel()).catch(() => undefined);
  sub.on("message", (ch: string, msg: string) => {
    if (ch !== channel()) return;
    try {
      const m = JSON.parse(msg) as { n: string; k: string | null; o: string };
      if (m.o === ORIGIN) return;
      const c = registry.caches.get(m.n);
      if (!c) return;
      if (m.k === null) c.clear();
      else c.delete(m.k);
    } catch {
      // Not ours.
    }
  });
}

// SET the value unless an invalidation tombstone exists.
const SET_UNLESS_INVALIDATED = "if redis.call('exists', KEYS[2]) == 0 then return redis.call('set', KEYS[1], ARGV[1], 'EX', ARGV[2]) end return 0";
// DEL the value and leave a tombstone for in-flight loads.
const INVALIDATE = "redis.call('del', KEYS[1]) return redis.call('set', KEYS[2], '1', 'EX', ARGV[1])";

export function createSharedCache<V>(opts: { name: string; ttlMs: number; redisTtlSec: number; max?: number }) {
  const l1 = createTtlCache<V>({ ttlMs: opts.ttlMs, max: opts.max });
  const inflight = new Map<string, Promise<V>>();
  const generation = new Map<string, number>();
  let epoch = 0;
  const genOf = (key: string) => `${epoch}:${generation.get(key) ?? 0}`;

  const local: Local = {
    delete(key) {
      l1.delete(key);
      inflight.delete(key);
      generation.set(key, (generation.get(key) ?? 0) + 1);
      if (generation.size > 10_000) generation.clear();
    },
    clear() {
      l1.clear();
      inflight.clear();
      generation.clear();
      epoch += 1;
    },
  };
  registry.caches.set(opts.name, local);

  async function readRemote(key: string): Promise<V | undefined> {
    const redis = getRedis();
    if (!redis) return undefined;
    try {
      const text = await withTimeout(redis.get(redisKey(opts.name, key)));
      return text == null ? undefined : decodeCacheValue<V>(text);
    } catch {
      return undefined;
    }
  }

  function writeRemote(key: string, value: V) {
    const redis = getRedis();
    if (!redis) return;
    withTimeout(redis.eval(SET_UNLESS_INVALIDATED, 2, redisKey(opts.name, key), tombKey(opts.name, key), encodeCacheValue(value), String(opts.redisTtlSec))).catch(() => undefined);
  }

  async function get(key: string, load: () => Promise<V>): Promise<V> {
    ensureSubscriber();
    const hit = l1.get(key);
    if (hit !== undefined) return hit;
    const pending = inflight.get(key);
    if (pending) return pending;
    const startedAt = genOf(key);
    const p = (async () => {
      const remote = await readRemote(key);
      if (remote !== undefined) return remote;
      const fresh = await load();
      if (genOf(key) === startedAt) writeRemote(key, fresh);
      return fresh;
    })().then(
      (v) => {
        if (genOf(key) === startedAt) {
          inflight.delete(key);
          l1.set(key, v);
        }
        return v;
      },
      (e) => {
        if (inflight.get(key) === p) inflight.delete(key);
        throw e;
      },
    );
    inflight.set(key, p);
    return p;
  }

  /** Drop the key here, in Redis and (via pub/sub) in every other process. */
  function invalidate(key: string): Promise<void> {
    local.delete(key);
    const redis = getRedis();
    if (!redis) return Promise.resolve();
    return withTimeout(
      Promise.all([
        redis.eval(INVALIDATE, 2, redisKey(opts.name, key), tombKey(opts.name, key), String(TOMBSTONE_SEC)),
        redis.publish(channel(), JSON.stringify({ n: opts.name, k: key, o: ORIGIN })),
      ]),
    ).then(
      () => undefined,
      () => undefined,
    );
  }

  return {
    get,
    invalidate,
    /** This process only (tests, or after a bulk change that also clears Redis by TTL). */
    clearLocal: () => local.clear(),
    get size() {
      return l1.size;
    },
  };
}
