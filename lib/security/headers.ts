/**
 * SEC-014: response security headers (applied to every route from next.config).
 *
 * The enforced CSP holds only directives that cannot break scripts or styles
 * (framing, base URI, plugins). The full allow-list policy ships as
 * Report-Only so violations are collected at /api/csp-report before it is
 * enforced (D-29).
 *
 * `CSP_MODE` moves through D-29 without a code change:
 *   report-only        (default) enforced subset + allow-list as Report-Only
 *   enforce            the allow-list policy is enforced (D-29 option b)
 *   nonce-report-only  pages get a per-request nonce + 'strict-dynamic' policy
 *                      from proxy.ts, as Report-Only (try option c safely)
 *   nonce              the nonce policy is enforced (option c: every page must
 *                      render dynamically, or its scripts carry no nonce)
 * Any other value falls back to report-only.
 */
export type CspMode = "report-only" | "enforce" | "nonce-report-only" | "nonce";

export function cspMode(value: string | undefined = process.env.CSP_MODE): CspMode {
  const v = (value ?? "").trim().toLowerCase();
  return v === "enforce" || v === "nonce-report-only" || v === "nonce" ? v : "report-only";
}

export const isNonceMode = (mode: CspMode = cspMode()) => mode === "nonce" || mode === "nonce-report-only";
export const REPORT_PATH = "/api/csp-report";

const IMG = [
  "https://res.cloudinary.com",
  "https://images.unsplash.com",
  "https://ui-avatars.com",
  "https://placehold.co",
  "https://cdn.jsdelivr.net",
  "https://images.shadcnspace.com",
  "https://*.basemaps.cartocdn.com",
  "https://basemaps.cartocdn.com",
  "https://tiles.openfreemap.org",
];
const CONNECT = [
  "https://api.cloudinary.com",
  "https://res.cloudinary.com",
  "https://basemaps.cartocdn.com",
  "https://*.basemaps.cartocdn.com",
  "https://tiles.openfreemap.org",
  "https://unpkg.com",
];
const FRAME = ["https://challenges.cloudflare.com", "https://maps.google.com", "https://www.google.com", "https://docs.google.com", "https://res.cloudinary.com"];

function extraOrigins(name: string): string[] {
  return (process.env[name] ?? "")
    .split(/[\s,]+/)
    .map((s) => s.trim())
    .filter((s) => /^https:\/\/[a-z0-9.*-]+(:\d+)?$/i.test(s));
}


/** OPS-009: private files redirect to signed links on the S3 endpoint, so its origin may serve images and frames. */
function storageOrigins(): string[] {
  const out = new Set<string>();
  for (const name of ["S3_PUBLIC_ENDPOINT", "S3_ENDPOINT", "S3_PUBLIC_BASE_URL"]) {
    try {
      const v = process.env[name];
      if (v && v.startsWith("https://")) out.add(new URL(v).origin);
    } catch {
      // ignore a malformed value
    }
  }
  return [...out];
}
function allowListDirectives(isDev: boolean): Record<string, string[]> {
  const glitchtip = (() => {
    try {
      return process.env.SENTRY_DSN ? [new URL(process.env.SENTRY_DSN).origin] : [];
    } catch {
      return [];
    }
  })();
  const directives: Record<string, string[]> = {
    "default-src": ["'self'"],
    "script-src": ["'self'", "'unsafe-inline'", "https://challenges.cloudflare.com", ...(isDev ? ["'unsafe-eval'"] : [])],
    "style-src": ["'self'", "'unsafe-inline'"],
    "img-src": ["'self'", "data:", "blob:", ...IMG, ...storageOrigins(), ...extraOrigins("CSP_EXTRA_IMG")],
    "font-src": ["'self'", "data:"],
    "connect-src": ["'self'", ...CONNECT, ...glitchtip, ...extraOrigins("CSP_EXTRA_CONNECT"), ...(isDev ? ["ws:"] : [])],
    "frame-src": ["'self'", "blob:", ...FRAME, ...storageOrigins()],
    "worker-src": ["'self'", "blob:"],
    "media-src": ["'self'", "blob:", "https://res.cloudinary.com", ...storageOrigins()],
    "object-src": ["'none'"],
    "base-uri": ["'self'"],
    "form-action": ["'self'"],
    "frame-ancestors": ["'self'"],
    "report-uri": [REPORT_PATH],
  };
  return directives;
}

const serialise = (directives: Record<string, string[]>) =>
  Object.entries(directives)
    .map(([k, v]) => `${k} ${v.join(" ")}`)
    .join("; ");

/** The host allow-list policy (Report-Only by default, enforced with `CSP_MODE=enforce`). */
export function reportOnlyPolicy(isDev = process.env.NODE_ENV === "development"): string {
  return serialise(allowListDirectives(isDev));
}

/**
 * D-29 option (c): the allow-list with scripts limited to this response's
 * nonce and what those scripts load ('strict-dynamic'). 'unsafe-inline' and
 * https: are fallbacks for old browsers only: a browser that understands
 * nonces ignores them. Styles keep 'unsafe-inline' (component libraries set
 * style attributes; a style nonce would switch that off).
 */
export function noncePolicy(nonce: string, isDev = process.env.NODE_ENV === "development"): string {
  if (!/^[A-Za-z0-9+/=_-]{16,}$/.test(nonce)) throw new Error("csp nonce must be base64, 16+ characters");
  const d = allowListDirectives(isDev);
  d["script-src"] = [`'nonce-${nonce}'`, "'strict-dynamic'", "'unsafe-inline'", "https:", ...(isDev ? ["'unsafe-eval'"] : [])];
  return serialise(d);
}

/** The response header a mode's page policy is sent under. */
export function cspHeaderName(mode: CspMode = cspMode()): "Content-Security-Policy" | "Content-Security-Policy-Report-Only" {
  return mode === "enforce" || mode === "nonce" ? "Content-Security-Policy" : "Content-Security-Policy-Report-Only";
}

/** Safe to enforce today: nothing here restricts scripts, styles or fetches. */
export const ENFORCED_CSP = "frame-ancestors 'self'; base-uri 'self'; object-src 'none'";

export function securityHeaders(opts: { isDev?: boolean; hsts?: boolean; mode?: CspMode } = {}) {
  const isDev = opts.isDev ?? process.env.NODE_ENV === "development";
  const mode = opts.mode ?? cspMode();
  const hsts = opts.hsts ?? !isDev;
  const h: Array<{ key: string; value: string }> = [
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    { key: "X-Frame-Options", value: "SAMEORIGIN" },
    { key: "Permissions-Policy", value: "camera=(self), microphone=(), geolocation=(self), payment=(), usb=(), interest-cohort=()" },
    { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  ];
  if (mode === "enforce") {
    // D-29 (b): the allow-list itself is enforced (it carries the subset's directives too).
    h.push({ key: "Content-Security-Policy", value: reportOnlyPolicy(isDev) });
  } else {
    h.push({ key: "Content-Security-Policy", value: ENFORCED_CSP });
    // In the nonce modes proxy.ts sends the page policy per request; API answers keep the subset.
    if (mode === "report-only") h.push({ key: "Content-Security-Policy-Report-Only", value: reportOnlyPolicy(isDev) });
  }
  // Two years, all subdomains (every host is HTTPS behind Traefik). No `preload`: that is a separate decision (D-29).
  if (hsts) h.push({ key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" });
  return h;
}
