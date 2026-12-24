/**
 * Host map (todov1/22 §1, DOM-001). Pure functions over a config object so they
 * can be unit tested; `hostConfigFromEnv()` builds the config at runtime.
 *
 *   <apex>, www.<apex>       marketing site
 *   admin.<apex>             platform console (PLATFORM_HOST)
 *   app.<apex>               account hub: signup, billing, workspace picker (ACCOUNT_HOST)
 *   api.<apex>               mobile/partner API + webhooks (API_HOST)
 *   {slug}.<apex>            tenant workspace (+ client portal)
 *   anything else            unknown → 404 (fail closed, SEC-011)
 *
 * Setting PLATFORM_HOST to the apex itself restores the legacy layout where
 * the platform console lived on the apex.
 */

export type HostClass =
  | { mode: "marketing"; slug: null }
  | { mode: "platform"; slug: null }
  | { mode: "account"; slug: null }
  | { mode: "api"; slug: null }
  | { mode: "tenant"; slug: string }
  | { mode: "unknown"; slug: string | null };

export type HostConfig = {
  /** Apex hostname without port, e.g. "opstrack.ng" or "localhost". */
  apex: string;
  /** Port suffix including ":" (dev only), e.g. ":3000"; "" in production. */
  port: string;
  platformHost: string;
  accountHost: string;
  apiHost: string;
  secure: boolean;
};

/**
 * Subdomains that can never be tenant slugs. Covers today's hosts plus names
 * reserved for future surfaces and infrastructure.
 */
export const RESERVED_SUBDOMAINS: ReadonlySet<string> = new Set([
  "www", "app", "admin", "api", "status", "docs", "demo", "mail", "mx", "smtp",
  "static", "cdn", "assets", "auth", "login", "help", "support", "billing", "pay",
  "console", "platform", "dev", "staging", "test", "ns1", "ns2", "webhooks",
  "_next", "portal", "blog", "id", "sso", "files", "media", "images",
  // DOM-003: infrastructure names that may be routed under the apex later.
  "s3", "minio", "registry", "grafana", "traefik", "ntfy", "n8n", "umami", "glitchtip",
  "uptime", "kuma", "metrics", "monitor", "health", "internal", "root", "system",
  "opstrack", "yusr", "email", "ftp", "vpn", "git", "ci", "beta", "sandbox", "localhost",
  "account", "accounts", "signup", "register", "checkout", "invoice", "invoices",
]);

/**
 * Names that were already reserved before the host map existed, so no
 * existing tenant can own them. Only these are refused at routing time; the
 * full RESERVED_SUBDOMAINS list is enforced at signup/rename (DOM-003), so a
 * tenant created earlier with a newly reserved name keeps working (D-20).
 */
const ROUTING_RESERVED: ReadonlySet<string> = new Set([
  "admin", "api", "www", "app", "auth", "static", "assets", "mail", "_next",
]);

export function isRoutingReserved(slug: string): boolean {
  return ROUTING_RESERVED.has(slug) || slug.startsWith("xn--") || slug.endsWith("-internal");
}

export function isReservedSubdomain(slug: string): boolean {
  if (RESERVED_SUBDOMAINS.has(slug)) return true;
  return slug.startsWith("xn--") || slug.endsWith("-internal");
}

function stripPort(host: string): string {
  return host.split(":")[0].toLowerCase().replace(/\.$/, "");
}

export function hostConfigFrom(input: {
  appDomain: string;
  platformHost?: string;
  accountHost?: string;
  apiHost?: string;
  nodeEnv?: string;
}): HostConfig {
  const [apexRaw, portRaw] = input.appDomain.split(":");
  const apex = apexRaw.toLowerCase();
  const port = portRaw ? `:${portRaw}` : "";
  return {
    apex,
    port,
    platformHost: stripPort(input.platformHost ?? `admin.${apex}`),
    accountHost: stripPort(input.accountHost ?? `app.${apex}`),
    apiHost: stripPort(input.apiHost ?? `api.${apex}`),
    secure: input.nodeEnv === "production",
  };
}

export function classifyHost(host: string | null | undefined, cfg: HostConfig): HostClass {
  if (!host) return { mode: "unknown", slug: null };
  const hostname = stripPort(host);
  if (!hostname) return { mode: "unknown", slug: null };

  // Exact matches first: dedicated hosts win over the apex/subdomain rules,
  // so PLATFORM_HOST === apex keeps the legacy layout working.
  if (hostname === cfg.platformHost) return { mode: "platform", slug: null };
  if (hostname === cfg.accountHost) return { mode: "account", slug: null };
  if (hostname === cfg.apiHost) return { mode: "api", slug: null };
  if (hostname === cfg.apex || hostname === `www.${cfg.apex}`) return { mode: "marketing", slug: null };

  if (!hostname.endsWith(`.${cfg.apex}`)) return { mode: "unknown", slug: hostname };
  const sub = hostname.slice(0, -1 * (cfg.apex.length + 1));
  if (!sub || sub.includes(".")) return { mode: "unknown", slug: sub || null };
  if (isRoutingReserved(sub)) return { mode: "unknown", slug: sub };
  return { mode: "tenant", slug: sub };
}

function origin(cfg: HostConfig, hostname: string): string {
  return `${cfg.secure ? "https" : "http"}://${hostname}${cfg.port}`;
}

export const originFor = {
  marketing: (cfg: HostConfig) => origin(cfg, cfg.apex),
  platform: (cfg: HostConfig) => origin(cfg, cfg.platformHost),
  account: (cfg: HostConfig) => origin(cfg, cfg.accountHost),
  api: (cfg: HostConfig) => origin(cfg, cfg.apiHost),
  tenant: (cfg: HostConfig, slug: string) => origin(cfg, `${slug}.${cfg.apex}`),
};

/** Runtime config from process.env (read lazily so tests can override env). */
export function hostConfigFromEnv(): HostConfig {
  return hostConfigFrom({
    appDomain: process.env.APP_DOMAIN ?? "localhost:3000",
    platformHost: process.env.PLATFORM_HOST || undefined,
    accountHost: process.env.ACCOUNT_HOST || undefined,
    apiHost: process.env.API_HOST || undefined,
    nodeEnv: process.env.NODE_ENV,
  });
}

export const urls = {
  platform: (path = "/") => `${originFor.platform(hostConfigFromEnv())}${path}`,
  account: (path = "/") => `${originFor.account(hostConfigFromEnv())}${path}`,
  api: (path = "/") => `${originFor.api(hostConfigFromEnv())}${path}`,
  marketing: (path = "/") => `${originFor.marketing(hostConfigFromEnv())}${path}`,
  tenant: (slug: string, path = "/") => `${originFor.tenant(hostConfigFromEnv(), slug)}${path}`,
};
