import { describe, expect, it, vi } from "vitest";
import { createTtlCache } from "@/lib/cache/ttl";

describe("ARCH-010 TTL cache", () => {
  it("expires, evicts the oldest, and shares one load between concurrent misses", async () => {
    let t = 0;
    const c = createTtlCache<number>({ ttlMs: 100, max: 2, now: () => t });
    const load = vi.fn(async () => 7);
    const [a, b] = await Promise.all([c.getOrLoad("k", load), c.getOrLoad("k", load)]);
    expect([a, b, load.mock.calls.length]).toEqual([7, 7, 1]);
    t = 99;
    expect(c.get("k")).toBe(7);
    t = 100;
    expect(c.get("k")).toBeUndefined();

    c.set("a", 1); c.set("b", 2); c.set("c", 3);
    expect([c.get("a"), c.get("b"), c.get("c"), c.size]).toEqual([undefined, 2, 3, 2]);
  });

  it("does not cache a failed load, and delete forces a reload", async () => {
    const c = createTtlCache<string>({ ttlMs: 1_000 });
    await expect(c.getOrLoad("x", async () => { throw new Error("db down"); })).rejects.toThrow("db down");
    expect(await c.getOrLoad("x", async () => "ok")).toBe("ok");
    c.delete("x");
    expect(await c.getOrLoad("x", async () => "fresh")).toBe("fresh");
  });
});
