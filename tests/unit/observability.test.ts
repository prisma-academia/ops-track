import { describe, expect, it } from "vitest";
import { buildEvent, parseDsn } from "@/lib/observability/glitchtip";

describe("OPS-011 GlitchTip reporter", () => {
  it("parses a DSN into the store endpoint", () => {
    expect(parseDsn("https://abc123@glitchtip.example.com/7")).toEqual({
      storeUrl: "https://glitchtip.example.com/api/7/store/",
      publicKey: "abc123",
    });
    expect(parseDsn("")).toBeNull();
    expect(parseDsn("not a url")).toBeNull();
  });
  it("never sends the query string", () => {
    const ev = buildEvent(new Error("boom"), { path: "/auth/reset?token=SECRET", method: "GET" });
    expect(JSON.stringify(ev)).not.toContain("SECRET");
    expect(ev.exception.values[0].value).toBe("boom");
  });
});
