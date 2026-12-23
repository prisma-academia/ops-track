/**
 * ARCH-010: a small in-process TTL cache (bounded, oldest evicted first).
 * Concurrent misses for one key share a single load. Each process keeps its
 * own copy, so a value may be up to ttlMs stale on another instance after an
 * invalidation; use it only where that is acceptable and say so at the call site.
 */
export function createTtlCache<V>(opts: { ttlMs: number; max?: number; now?: () => number }) {
  const max = opts.max ?? 5_000;
  const clock = opts.now ?? Date.now;
  const values = new Map<string, { at: number; value: V }>();
  const inflight = new Map<string, Promise<V>>();

  function get(key: string): V | undefined {
    const hit = values.get(key);
    if (!hit) return undefined;
    if (clock() - hit.at >= opts.ttlMs) {
      values.delete(key);
      return undefined;
    }
    return hit.value;
  }

  function set(key: string, value: V) {
    values.delete(key);
    if (values.size >= max) values.delete(values.keys().next().value as string);
    values.set(key, { at: clock(), value });
  }

  async function getOrLoad(key: string, load: () => Promise<V>): Promise<V> {
    const hit = get(key);
    if (hit !== undefined) return hit;
    const pending = inflight.get(key);
    if (pending) return pending;
    const p = load().then(
      (v) => { inflight.delete(key); set(key, v); return v; },
      (e) => { inflight.delete(key); throw e; },
    );
    inflight.set(key, p);
    return p;
  }

  return {
    get,
    set,
    getOrLoad,
    delete: (key: string) => { values.delete(key); inflight.delete(key); },
    clear: () => { values.clear(); inflight.clear(); },
    get size() { return values.size; },
  };
}
