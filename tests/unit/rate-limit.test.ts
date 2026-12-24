import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db/client", () => ({ prisma: {} }));

async function load(enabled: string) {
  vi.resetModules();
  process.env.RATE_LIMIT_ENABLED = enabled;
  delete process.env.REDIS_URL;
  return import("@/lib/auth/rate-limit");
}

afterEach(() => {
  process.env.RATE_LIMIT_ENABLED = "false";
});

describe("OPS-010 rate limiting", () => {
  it("limits per key without Redis (in-memory, never fails open)", async () => {
    const { enforceRateLimit } = await load("true");
    const preset = { name: "t-mem", limit: 3, windowSeconds: 60 };
    for (let i = 0; i < 3; i++) await enforceRateLimit(preset, ["1.1.1.1", "a@x.ng"]);
    await expect(enforceRateLimit(preset, ["1.1.1.1", "a@x.ng"])).rejects.toMatchObject({ status: 429 });
    // A different bucket is unaffected.
    await expect(enforceRateLimit(preset, ["2.2.2.2", "a@x.ng"])).resolves.toBeUndefined();
  });

  it("is a no-op when disabled", async () => {
    const { enforceRateLimit } = await load("false");
    const preset = { name: "t-off", limit: 1, windowSeconds: 60 };
    await enforceRateLimit(preset, ["k"]);
    await expect(enforceRateLimit(preset, ["k"])).resolves.toBeUndefined();
  });
});
