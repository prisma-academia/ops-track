import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db/client", () => ({ prisma: {} }));
const { withToken, MAX_TOKENS } = await import("@/lib/notifications/push-tokens");

describe("NOT-002 push token list", () => {
  it("adds once and moves a re-registered token to the end", () => {
    expect(withToken(["a", "b"], "a")).toEqual(["b", "a"]);
    expect(withToken([], "a")).toEqual(["a"]);
  });
  it("keeps at most MAX_TOKENS devices (oldest dropped)", () => {
    const many = Array.from({ length: MAX_TOKENS }, (_, i) => `t${i}`);
    const next = withToken(many, "new");
    expect(next).toHaveLength(MAX_TOKENS);
    expect(next[0]).toBe("t1");
    expect(next.at(-1)).toBe("new");
  });
});
