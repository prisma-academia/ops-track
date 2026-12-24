import { describe, expect, it } from "vitest";
import { ENFORCED_CSP, reportOnlyPolicy, securityHeaders } from "@/lib/security/headers";

describe("SEC-014 security headers", () => {
  it("enforced CSP never restricts scripts/styles/fetches", () => {
    expect(ENFORCED_CSP).not.toMatch(/script-src|style-src|default-src|connect-src/);
    expect(ENFORCED_CSP).toContain("frame-ancestors 'self'");
  });
  it("HSTS only outside dev; no preload", () => {
    const prod = securityHeaders({ isDev: false });
    const dev = securityHeaders({ isDev: true });
    expect(prod.find((h) => h.key === "Strict-Transport-Security")?.value).toBe("max-age=63072000; includeSubDomains");
    expect(dev.find((h) => h.key === "Strict-Transport-Security")).toBeUndefined();
  });
  it("report-only policy reports and allows the known upload/image hosts", () => {
    const p = reportOnlyPolicy(false);
    expect(p).toContain("report-uri /api/csp-report");
    expect(p).toContain("https://api.cloudinary.com");
    expect(p).not.toContain("unsafe-eval");
    expect(reportOnlyPolicy(true)).toContain("'unsafe-eval'");
  });
  it("ignores malformed extra origins", () => {
    process.env.CSP_EXTRA_CONNECT = "https://ok.example.com, javascript:alert(1) http://plain.example.com";
    const p = reportOnlyPolicy(false);
    expect(p).toContain("https://ok.example.com");
    expect(p).not.toContain("javascript:");
    expect(p).not.toContain("http://plain");
    delete process.env.CSP_EXTRA_CONNECT;
  });
});
