/**
 * SEC-014: response security headers (applied to every route from next.config).
 *
 * The enforced CSP holds only directives that cannot break scripts or styles
 * (framing, base URI, plugins). The full allow-list policy ships as
 * Report-Only so violations are collected at /api/csp-report before it is
 * enforced (D-29). A nonce-based script policy needs every page to render
 * dynamically, so it waits for that decision.
 */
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
export function reportOnlyPolicy(isDev = process.env.NODE_ENV === "development"): string {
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
  return Object.entries(directives)
    .map(([k, v]) => `${k} ${v.join(" ")}`)
    .join("; ");
}

/** Safe to enforce today: nothing here restricts scripts, styles or fetches. */
export const ENFORCED_CSP = "frame-ancestors 'self'; base-uri 'self'; object-src 'none'";

export function securityHeaders(opts: { isDev?: boolean; hsts?: boolean } = {}) {
  const isDev = opts.isDev ?? process.env.NODE_ENV === "development";
  const hsts = opts.hsts ?? !isDev;
  const h: Array<{ key: string; value: string }> = [
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    { key: "X-Frame-Options", value: "SAMEORIGIN" },
    { key: "Permissions-Policy", value: "camera=(self), microphone=(), geolocation=(self), payment=(), usb=(), interest-cohort=()" },
    { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
    { key: "Content-Security-Policy", value: ENFORCED_CSP },
    { key: "Content-Security-Policy-Report-Only", value: reportOnlyPolicy(isDev) },
  ];
  // Two years, all subdomains (every host is HTTPS behind Traefik). No `preload`: that is a separate decision (D-29).
  if (hsts) h.push({ key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" });
  return h;
}
