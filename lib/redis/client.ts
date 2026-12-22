import Redis from "ioredis";

/**
 * OPS-010: one lazily-created ioredis connection per process, against the
 * shared Dokploy Redis (todov1/21). Keys are namespaced with REDIS_KEY_PREFIX
 * so OpsTrack never collides with other apps on the same instance.
 * Returns null when REDIS_URL is not configured.
 */
let client: Redis | null | undefined;

export function redisPrefix(): string {
  return process.env.REDIS_KEY_PREFIX || "opstrack:";
}

export function getRedis(): Redis | null {
  if (client !== undefined) return client;
  const url = process.env.REDIS_URL;
  if (!url) {
    client = null;
    return client;
  }
  client = new Redis(url, {
    keyPrefix: redisPrefix(),
    lazyConnect: false,
    enableOfflineQueue: false,
    maxRetriesPerRequest: 1,
    connectTimeout: 2000,
    retryStrategy: (times) => Math.min(times * 500, 5000),
  });
  client.on("error", () => {
    // Connection errors are surfaced through health checks and the
    // rate limiter's insurance fallback; avoid log floods here.
  });
  return client;
}

export async function pingRedis(timeoutMs = 1000): Promise<boolean> {
  const r = getRedis();
  if (!r) return false;
  try {
    const res = await Promise.race([
      r.ping(),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error("timeout")), timeoutMs)),
    ]);
    return res === "PONG";
  } catch {
    return false;
  }
}
