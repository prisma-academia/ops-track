import type { HostClass } from "@/lib/hosts";

/**
 * DOM-002: which API families each host may serve (todov1/22 §1, rules 2-5).
 * Fail closed: an API family not listed for a host answers 404 there, and an
 * unknown host serves only the host-independent endpoints.
 *
 * Deliberate allowances (D-38):
 *  - tenant/client APIs also answer on api., app. and the apex because the
 *    mobile app sends bearer tokens + `x-tenant-slug` there until /api/v1 exists;
 *    session cookies are host-only, so only bearer tokens work off-tenant.
 *  - webhooks also answer on the apex and the console host for provider URLs
 *    registered before api.<domain> existed.
 */
type Mode = HostClass["mode"];

/** Served on every host, including unknown ones (container health checks, schedulers, CSP reports). */
const ANY_HOST = ["/api/health", "/api/csp-report", "/api/platform/cron/"];

const FAMILIES: Record<Mode, readonly string[]> = {
  platform: ["auth", "platform", "demo", "webhooks"],
  // FLT-012: `partner` is the transporter portal API (cookie sessions on the workspace host only).
  tenant: ["auth", "tenant", "client", "partner"],
  account: ["auth", "tenant", "client"],
  api: ["auth", "tenant", "client", "webhooks", "v1"],
  marketing: ["auth", "tenant", "client", "demo", "webhooks"],
  unknown: [],
};

// ARCH-009: `sync` is an alias of /api/tenant/sync (next.config rewrites).
// FLT-012: `partner` (transporter portal) is published in the v1 document too.
const V1_FAMILIES = ["auth", "tenant", "client", "sync", "openapi.json", "sdk.ts", "partner"];

export function apiAllowedOnHost(mode: Mode, path: string): boolean {
  if (ANY_HOST.some((p) => (p.endsWith("/") ? path.startsWith(p) : path === p || path.startsWith(`${p}/`)))) return true;
  const [, , family = "", sub = ""] = path.split("/");
  // ARCH-008: /api/v1 carries only the app-facing families, plus its own spec and generated client.
  if (family === "v1" && !V1_FAMILIES.includes(sub)) return false;
  return FAMILIES[mode]?.includes(family) ?? false;
}
