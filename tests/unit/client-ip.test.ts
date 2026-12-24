import { describe, expect, it } from "vitest";
import { clientIpFrom } from "@/lib/net/client-ip";

const h = (xff?: string, real?: string) => {
  const headers = new Headers();
  if (xff !== undefined) headers.set("x-forwarded-for", xff);
  if (real !== undefined) headers.set("x-real-ip", real);
  return headers;
};

describe("SEC-018 trusted-proxy client IP", () => {
  it("ignores a spoofed left-most entry (1 hop: Traefik)", () => {
    expect(clientIpFrom(h("6.6.6.6, 41.58.1.2"), 1)).toBe("41.58.1.2");
  });
  it("uses the entry before Cloudflare with 2 hops", () => {
    expect(clientIpFrom(h("6.6.6.6, 41.58.1.2, 172.70.1.1"), 2)).toBe("41.58.1.2");
  });
  it("handles a single entry and short lists", () => {
    expect(clientIpFrom(h("41.58.1.2"), 2)).toBe("41.58.1.2");
  });
  it("normalises ports, brackets and IPv4-mapped IPv6", () => {
    expect(clientIpFrom(h("41.58.1.2:5555"), 1)).toBe("41.58.1.2");
    expect(clientIpFrom(h("[2001:db8::1]:443"), 1)).toBe("2001:db8::1");
    expect(clientIpFrom(h("::ffff:41.58.1.2"), 1)).toBe("41.58.1.2");
  });
  it("rejects garbage and falls back to x-real-ip", () => {
    expect(clientIpFrom(h("not-an-ip"), 1)).toBeNull();
    expect(clientIpFrom(h("not-an-ip", "41.58.1.2"), 1)).toBe("41.58.1.2");
    expect(clientIpFrom(h(), 1)).toBeNull();
  });
});
