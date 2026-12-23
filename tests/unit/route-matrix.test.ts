import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { apiAllowedOnHost } from "@/lib/routing/api-host-policy";
import { proxy } from "@/proxy";

describe("DOM-002 API allow-list per host", () => {
  const cases: Array<[string, string, boolean]> = [
    // console host
    ["platform", "/api/platform/tenants", true],
    ["platform", "/api/tenant/sales", false],
    ["platform", "/api/client/wallet", false],
    // tenant host
    ["tenant", "/api/tenant/sales", true],
    ["tenant", "/api/client/wallet", true],
    ["tenant", "/api/platform/tenants", false],
    ["tenant", "/api/platform/billing", false],
    ["tenant", "/api/webhooks/yusr", false],
    ["tenant", "/api/demo", false],
    // api host
    ["api", "/api/webhooks/yusr", true],
    ["api", "/api/tenant/sales", true], // mobile bearer + x-tenant-slug (D-38)
    ["api", "/api/platform/users", false],
    // ARCH-008: /api/v1 on the api host, app-facing families only
    ["api", "/api/v1/tenant/sales", true],
    ["api", "/api/v1/client/kyc", true],
    ["api", "/api/v1/openapi.json", true],
    ["api", "/api/v1/sdk.ts", true],
    ["api", "/api/v1/platform/tenants", false],
    ["api", "/api/v1/webhooks/paystack", false],
    ["tenant", "/api/v1/tenant/sales", false],
    // account host
    ["account", "/api/auth/register/start", true],
    ["account", "/api/platform/tenants", false],
    ["account", "/api/webhooks/yusr", false],
    // host-independent endpoints
    ["unknown", "/api/health", true],
    ["unknown", "/api/platform/cron/outbox", true],
    ["tenant", "/api/platform/cron/billing", true],
    ["unknown", "/api/csp-report", true],
    ["unknown", "/api/tenant/sales", false],
    ["unknown", "/api/auth/login", false],
    ["unknown", "/api/healthz", false],
  ];
  it.each(cases)("%s %s → %s", (mode, path, allowed) => {
    expect(apiAllowedOnHost(mode as never, path)).toBe(allowed);
  });
});

describe("DOM-002 proxy enforcement", () => {
  const prev = process.env.APP_DOMAIN;
  beforeAll(() => {
    process.env.APP_DOMAIN = "opstrack.ng";
  });
  afterAll(() => {
    process.env.APP_DOMAIN = prev;
  });
  const call = (host: string, path: string, cookie?: string) =>
    proxy(new NextRequest(`https://${host}${path}`, { headers: { host, ...(cookie ? { cookie } : {}) } }));

  it("404s the platform API on a tenant host and passes the tenant API", async () => {
    const r = call("acme.opstrack.ng", "/api/platform/tenants");
    expect(r.status).toBe(404);
    expect(await r.json()).toMatchObject({ error: { code: "not_found" } });
    expect(call("acme.opstrack.ng", "/api/tenant/sales").headers.get("x-middleware-next")).toBe("1");
  });

  it("404s tenant workspace and portal pages on the console host", () => {
    expect(call("admin.opstrack.ng", "/admin/station").status).toBe(404);
    expect(call("admin.opstrack.ng", "/c/dashboard").status).toBe(404);
  });

  it("an unknown host serves nothing but health", () => {
    expect(call("evil.example.com", "/api/tenant/sales").status).toBe(404);
    expect(call("evil.example.com", "/api/health").headers.get("x-middleware-next")).toBe("1");
  });
});
