import { NextResponse, type NextRequest } from "next/server";
import { resolveHost } from "@/lib/auth/context";
import { classifyHost, hostConfigFromEnv, originFor } from "@/lib/hosts";
import { sessionCookieNames, type SessionKind } from "@/lib/auth/session-token";

/** A session cookie of this kind is present (any current or legacy name). Presence only: the guards validate it. */
function hasSessionCookie(request: NextRequest, kind: SessionKind): boolean {
  return sessionCookieNames(kind).some((name) => !!request.cookies.get(name)?.value);
}
import { apiAllowedOnHost } from "@/lib/routing/api-host-policy";

const PUBLIC_PLATFORM = [
  "/",
  "/auth/login",
  "/auth/change-password",
  "/auth/mfa",
  "/auth/register",
  "/auth/forgot-password",
  "/auth/reset-password",
];
const PUBLIC_ADMIN = [
  "/admin/auth/login",
  "/admin/auth/change-password",
  "/admin/auth/forgot-password",
  "/admin/auth/reset-password",
  "/admin/auth/handoff", // DOM-005: exchanges a one-time code for a session
];
const PUBLIC_CLIENT = [
  "/auth/login",
  "/auth/register",
  "/auth/forgot-password",
  "/auth/reset-password",
  "/auth/change-password",
];

function inList(path: string, list: string[]): boolean {
  return list.some((p) => path === p || path.startsWith(`${p}/`));
}

export function proxy(request: NextRequest) {
  const host = request.headers.get("host");
  const url = request.nextUrl;
  const path = url.pathname;

  const ctx = resolveHost(host);

  // DOM-002: per-host API allow-list (404 for an API family the host does not serve).
  if (path.startsWith("/api/")) {
    // UX-006: every API response carries a request id the client can quote to support.
    const requestId = crypto.randomUUID();
    if (!apiAllowedOnHost(ctx.mode, path)) {
      return NextResponse.json(
        { data: null, error: { code: "not_found", message: "Not found." } },
        { status: 404, headers: { "x-request-id": requestId } },
      );
    }
    const requestHeaders = new Headers(request.headers);
    requestHeaders.set("x-request-id", requestId);
    const res = NextResponse.next({ request: { headers: requestHeaders } });
    res.headers.set("x-request-id", requestId);
    return res;
  }
  if (path.startsWith("/_next/") || path === "/favicon.ico" || path.startsWith("/assets/")) {
    return NextResponse.next();
  }
  // Maintenance screen must serve on any host without auth/rewrite so the
  // lifecycle redirect (PRD §13) does not loop back to a login redirect.
  if (path === "/maintenance") return NextResponse.next();

  switch (ctx.mode) {
    case "platform":
      return handlePlatform(request);
    case "tenant":
      return handleTenant(request);
    case "marketing":
      return handleMarketing(request);
    case "account":
      return handleAccount(request);
    case "api":
      // api.<domain> serves /api/* only (allow-listed above).
      return notFound(request);
    default:
      return notFound(request);
  }
}

/**
 * Public origin of the current request, from the host map — never from
 * request.nextUrl, which behind Traefik/standalone carries the container's
 * internal address (verified in the OPS-001 smoke test).
 */
function publicOrigin(request: NextRequest): string {
  const cfg = hostConfigFromEnv();
  const ctx = classifyHost(request.headers.get("host"), cfg);
  switch (ctx.mode) {
    case "platform":
      return originFor.platform(cfg);
    case "account":
      return originFor.account(cfg);
    case "api":
      return originFor.api(cfg);
    case "marketing":
      return originFor.marketing(cfg);
    case "tenant":
      return originFor.tenant(cfg, ctx.slug);
    default:
      return request.nextUrl.origin;
  }
}

function redirectSameHost(request: NextRequest, pathname: string) {
  return NextResponse.redirect(new URL(`${pathname}${request.nextUrl.search}`, publicOrigin(request)));
}

function notFound(request: NextRequest) {
  const u = request.nextUrl.clone();
  u.pathname = "/unknown-tenant";
  return NextResponse.rewrite(u, { status: 404 });
}

/** Public marketing pages served on the apex / www host. */
const MARKETING_PATHS = ["/", "/demo", "/unknown-tenant", "/privacy", "/terms"];

function handleMarketing(request: NextRequest) {
  const url = request.nextUrl;
  const path = url.pathname;
  if (MARKETING_PATHS.includes(path)) return NextResponse.next();
  const cfg = hostConfigFromEnv();
  // Self-serve signup lives on the account host (todov1/22-23).
  if (path === "/auth/register" || path.startsWith("/auth/register/")) {
    return NextResponse.redirect(new URL(`${path}${url.search}`, originFor.account(cfg)));
  }
  // Everything else on the apex was the old platform console: send old
  // bookmarks to the dedicated platform host.
  return NextResponse.redirect(new URL(`${path}${url.search}`, originFor.platform(cfg)));
}

/** Account hub (app.<domain>): self-serve signup today; billing & workspace picker next. */
const ACCOUNT_PATHS = ["/auth/register", "/unknown-tenant"];

function handleAccount(request: NextRequest) {
  const url = request.nextUrl;
  const path = url.pathname;
  if (path === "/") {
    return redirectSameHost(request, "/auth/register");
  }
  if (inList(path, ACCOUNT_PATHS)) return NextResponse.next();
  return notFound(request);
}

function handlePlatform(request: NextRequest) {
  const url = request.nextUrl;
  const path = url.pathname;
  const hasSession = hasSessionCookie(request, "PLATFORM");
  const cfg = hostConfigFromEnv();

  // DOM-002: the console host never serves tenant workspace or client portal pages.
  if (path === "/admin" || path.startsWith("/admin/") || path === "/c" || path.startsWith("/c/")) {
    return notFound(request);
  }
  if (path === "/") {
    // Legacy layout (PLATFORM_HOST === apex) keeps the landing page on "/".
    if (cfg.platformHost === cfg.apex) return NextResponse.next();
    return redirectSameHost(request, hasSession ? "/dashboard" : "/auth/login");
  }
  if (path === "/demo" && cfg.platformHost !== cfg.apex) {
    return NextResponse.redirect(new URL(path, originFor.marketing(cfg)));
  }
  if (inList(path, PUBLIC_PLATFORM)) {
    return NextResponse.next();
  }
  if (!hasSession) {
    return redirectSameHost(request, "/auth/login");
  }
  return NextResponse.next();
}

function handleTenant(request: NextRequest) {
  const url = request.nextUrl;
  const path = url.pathname;
  const isAdmin = path === "/admin" || path.startsWith("/admin/");

  if (isAdmin) return handleAdmin(request);
  return handleClient(request);
}

function handleAdmin(request: NextRequest) {
  const url = request.nextUrl;
  const path = url.pathname;
  const hasSession = hasSessionCookie(request, "TENANT");

  if (inList(path, PUBLIC_ADMIN)) {
    return NextResponse.next();
  }
  if (!hasSession) {
    return redirectSameHost(request, "/admin/auth/login");
  }
  return NextResponse.next();
}

function handleClient(request: NextRequest) {
  const url = request.nextUrl;
  const path = url.pathname;
  const hasSession = hasSessionCookie(request, "CLIENT");

  if (path === "/") {
    if (hasSession) {
      return redirectSameHost(request, "/dashboard");
    }
    return NextResponse.rewrite(new URL(`/c${url.search}`, url));
  }
  if (inList(path, PUBLIC_CLIENT)) {
    return NextResponse.rewrite(new URL(`/c${path}${url.search}`, url));
  }
  if (!hasSession) {
    return redirectSameHost(request, "/auth/login");
  }
  return NextResponse.rewrite(new URL(`/c${path}${url.search}`, url));
}

export const config = {
  // API routes pass through the host allow-list (DOM-002) but are never
  // rewritten. The multipart upload route is excluded so large receipts are not
  // buffered by the proxy body limit; it applies the same policy itself.
  matcher: ["/((?!api/tenant/upload/direct|_next/static|_next/image|favicon.ico|.*\\..*).*)"],
};
