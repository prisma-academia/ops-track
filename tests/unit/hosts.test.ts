import { describe, expect, it } from "vitest";
import { classifyHost, hostConfigFrom, originFor } from "@/lib/hosts";

const prod = hostConfigFrom({ appDomain: "opstrack.ng", nodeEnv: "production" });
const dev = hostConfigFrom({ appDomain: "localhost:3000", nodeEnv: "development" });

describe("DOM-001 host map", () => {
  it.each([
    ["opstrack.ng", "marketing"],
    ["www.opstrack.ng", "marketing"],
    ["admin.opstrack.ng", "platform"],
    ["app.opstrack.ng", "account"],
    ["api.opstrack.ng", "api"],
    ["acme.opstrack.ng", "tenant"],
    ["ACME.OPSTRACK.NG:443", "tenant"],
  ])("%s → %s", (host, mode) => {
    expect(classifyHost(host, prod).mode).toBe(mode);
  });

  it("extracts the tenant slug", () => {
    expect(classifyHost("acme.opstrack.ng", prod)).toEqual({ mode: "tenant", slug: "acme" });
  });
});

describe("SEC-011 fail closed", () => {
  it.each([
    [null],
    [""],
    ["203.0.113.10"],
    ["evil.example.com"],
    ["opstrack.ng.evil.com"],
    ["a.b.opstrack.ng"],
    ["xn--abc.opstrack.ng"],
  ])("%s is unknown, never platform", (host) => {
    expect(classifyHost(host as string | null, prod).mode).toBe("unknown");
  });
});

describe("D-20 existing tenants with newly reserved names keep routing", () => {
  it("status/console resolve as tenant hosts (signup still refuses them)", () => {
    expect(classifyHost("status.opstrack.ng", prod)).toEqual({ mode: "tenant", slug: "status" });
    expect(classifyHost("admin-internal.opstrack.ng", prod).mode).toBe("unknown");
  });
});

describe("legacy layout and dev", () => {
  it("PLATFORM_HOST equal to the apex keeps the console on the apex", () => {
    const legacy = hostConfigFrom({ appDomain: "opstrack.ng", platformHost: "opstrack.ng" });
    expect(classifyHost("opstrack.ng", legacy).mode).toBe("platform");
  });
  it("works on *.localhost with a port", () => {
    expect(classifyHost("admin.localhost:3000", dev).mode).toBe("platform");
    expect(classifyHost("acme.localhost:3000", dev)).toEqual({ mode: "tenant", slug: "acme" });
    expect(classifyHost("localhost:3000", dev).mode).toBe("marketing");
  });
  it("builds https origins in production and keeps the dev port", () => {
    expect(originFor.platform(prod)).toBe("https://admin.opstrack.ng");
    expect(originFor.tenant(prod, "acme")).toBe("https://acme.opstrack.ng");
    expect(originFor.account(dev)).toBe("http://app.localhost:3000");
  });
});

describe("DOM-003 reserved slugs", () => {
  it("rejects reserved and infrastructure names at signup", async () => {
    const { isValidSlug } = await import("@/lib/auth/context");
    for (const slug of ["admin", "app", "api", "status", "registry", "s3", "xn--abc", "billing-internal", "checkout"]) {
      expect(isValidSlug(slug), slug).toBe(false);
    }
    expect(isValidSlug("acme-fuels")).toBe(true);
  });
});
