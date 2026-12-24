import { NextResponse, type NextRequest } from "next/server";
import { resolveHost } from "@/lib/auth/context";
import { classifyHost, hostConfigFromEnv, originFor } from "@/lib/hosts";
import { sessionCookieNames, type SessionKind } from "@/lib/auth/session-token";
import { cspHeaderName, cspMode, isNonceMode, noncePolicy } from "@/lib/security/headers";

/** A session cookie of this kind is present (any current or legacy name). Presence only: the guards validate it. */
function hasSessionCookie(request: NextRequest, kind: SessionKind): boolean {
  return sessionCookieNames(kind).some((name) => !!request.cookies.get(name)?.value);
}
import { apiAllowedOnHost } from "@/lib/routing/api-host-policy";
import { mergeQuery, workspaceRedirect, workspaceRewrite } from "@/lib/workspace/routes";
import {
  LEGACY_SCOPE_COOKIE,
  SCOPE_COOKIE,
  SCOPE_COOKIE_MAX_AGE,
  SCOPE_HEADER,
  SCOPE_PARAM,
  formatScope,
  parseScopeParam,
} from "@/lib/workspace/scope";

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
  "/admin/auth/mfa", // ID-005: authenticator step of workspace sign-in (the page checks the pending session)
  "/admin/auth/forgot-password",
  "/admin/auth/reset-password",
  "/admin/auth/handoff", // DOM-005: exchanges a one-time code for a session
  "/admin/driver", // FLT-011: the driver's trip page, opened with a signed trip link (no account)
];
const PUBLIC_CLIENT = [
  "/auth/login",
  // COM-003: a team member sets their password from an invite link.
  "/auth/accept-invite",
  "/auth/register",
  "/auth/forgot-password",
  "/auth/reset-password",
  "/auth/change-password",
  // COM-002: approve or decline a waiting fill from a one-time link (no sign-in).
  "/auth/approve-fill",
];

function inList(path: string, list: string[]): boolean {
  return list.some((p) => path === p || path.startsWith(`${p}/`));
}

/**
 * SEC-014 / D-29 (c): with `CSP_MODE=nonce` or `nonce-report-only`, every page
 * request gets a fresh nonce. The policy rides on the forwarded request (Next
 * reads the nonce from it and puts it on its own scripts) and on the response.
 */
const PAGE_CSP = new WeakMap<NextRequest, { name: string; value: string }>();

function newNonce(): string {
  const bytes = new Uint8Array(18);
  crypto.getRandomValues(bytes);
  return btoa(String.fromCharCode(...bytes));
}

/** Request headers to forward: `base` (or a copy of the request's) with the page policy added, or undefined when nothing changes. */
function forwardHeaders(request: NextRequest, base?: Headers): Headers | undefined {
  const csp = PAGE_CSP.get(request);
  if (!csp) return base;
  const h = base ?? new Headers(request.headers);
  h.set(csp.name, csp.value);
  return h;
}

function pass(request: NextRequest) {
  const headers = forwardHeaders(request);
  return headers ? NextResponse.next({ request: { headers } }) : NextResponse.next();
}

function rewriteWith(request: NextRequest, to: URL, init?: { status?: number }) {
  const headers = forwardHeaders(request);
  return NextResponse.rewrite(to, headers ? { ...init, request: { headers } } : init);
}

export function proxy(request: NextRequest) {
  const path = request.nextUrl.pathname;
  const mode = cspMode();
  if (!isNonceMode(mode) || path.startsWith("/api/") || path.startsWith("/_next/")) return routeRequest(request);
  const csp = { name: cspHeaderName(mode), value: noncePolicy(newNonce()) };
  PAGE_CSP.set(request, csp);
  const res = routeRequest(request);
  // Redirects carry no page; everything else gets the same policy the render used.
  if (!res.headers.get("location")) res.headers.set(csp.name, csp.value);
  return res;
}

function routeRequest(request: NextRequest) {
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
    // ID-008: the auth guards refuse mutations in a view-only support session (set here only, never trusted from the caller).
    requestHeaders.set("x-opstrack-method", request.method);
    // Q32: the path a support edit session changed, for its audit row (set here only).
    requestHeaders.set("x-opstrack-path", path);
    // UX-003: the scope header is set by this proxy only, never by the caller.
    requestHeaders.delete(SCOPE_HEADER);
    const res = NextResponse.next({ request: { headers: requestHeaders } });
    res.headers.set("x-request-id", requestId);
    return res;
  }
  if (path.startsWith("/_next/") || path === "/favicon.ico" || path.startsWith("/assets/")) {
    return NextResponse.next();
  }
  // Maintenance screen must serve on any host without auth/rewrite so the
  // lifecycle redirect (PRD §13) does not loop back to a login redirect.
  if (path === "/maintenance") return pass(request);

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
  return rewriteWith(request, u, { status: 404 });
}

/** Public marketing pages served on the apex / www host. */
const MARKETING_PATHS = ["/", "/demo", "/unknown-tenant", "/privacy", "/terms"];

function handleMarketing(request: NextRequest) {
  const url = request.nextUrl;
  const path = url.pathname;
  if (MARKETING_PATHS.includes(path)) return pass(request);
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
  if (inList(path, ACCOUNT_PATHS)) return pass(request);
  return notFound(request);
}

function handlePlatform(request: NextRequest) {
  const url = request.nextUrl;
  const path = url.pathname;
  const hasSession = hasSessionCookie(request, "PLATFORM");
  const cfg = hostConfigFromEnv();

  // DOM-002: the console host never serves tenant workspace or client portal pages.
  if (path === "/admin" || path.startsWith("/admin/") || path === "/c" || path.startsWith("/c/") || path === "/partner" || path.startsWith("/partner/")) {
    return notFound(request);
  }
  if (path === "/") {
    // Legacy layout (PLATFORM_HOST === apex) keeps the landing page on "/".
    if (cfg.platformHost === cfg.apex) return pass(request);
    return redirectSameHost(request, hasSession ? "/dashboard" : "/auth/login");
  }
  if (path === "/demo" && cfg.platformHost !== cfg.apex) {
    return NextResponse.redirect(new URL(path, originFor.marketing(cfg)));
  }
  if (inList(path, PUBLIC_PLATFORM)) {
    return pass(request);
  }
  if (!hasSession) {
    return redirectSameHost(request, "/auth/login");
  }
  return pass(request);
}

function handleTenant(request: NextRequest) {
  const url = request.nextUrl;
  const path = url.pathname;
  const isAdmin = path === "/admin" || path.startsWith("/admin/");

  if (isAdmin) return handleAdmin(request);
  // UX-010: the page a document's QR code opens is public and lives outside the client portal.
  if (path.startsWith("/verify/")) return pass(request);
  // FLT-012: the transporter portal has its own sign-in and session.
  if (path === "/partner" || path.startsWith("/partner/")) return handlePartner(request);
  return handleClient(request);
}

/** FLT-012: the sign-in and set-password pages of the transporter portal need no session. */
const PUBLIC_PARTNER = ["/partner/login", "/partner/accept-invite"];

function handlePartner(request: NextRequest) {
  const path = request.nextUrl.pathname;
  if (inList(path, PUBLIC_PARTNER)) return pass(request);
  if (!hasSessionCookie(request, "TRANSPORTER")) return redirectSameHost(request, "/partner/login");
  return pass(request);
}

function handleAdmin(request: NextRequest) {
  const url = request.nextUrl;
  const path = url.pathname;
  const hasSession = hasSessionCookie(request, "TENANT");

  if (inList(path, PUBLIC_ADMIN)) {
    return pass(request);
  }
  // UX-003: old workspace URLs move to their lens (301; 307 for the landing page).
  const moved = workspaceRedirect(path);
  if (moved) {
    const status = !moved.permanent ? 307 : request.method === "GET" || request.method === "HEAD" ? 301 : 308;
    return NextResponse.redirect(new URL(mergeQuery(moved.location, url.search), publicOrigin(request)), status);
  }
  if (!hasSession) {
    return redirectSameHost(request, "/admin/auth/login");
  }
  return withWorkspaceScope(request, workspaceRewrite(path));
}

/**
 * UX-003: serve a new lens URL from the page that lives at the old place, and
 * remember a scope chosen in the URL (`?scope=`) in a server-set cookie. The
 * shape is checked here; the ids are checked on the server against what the
 * person may see.
 */
function withWorkspaceScope(request: NextRequest, rewriteTo: string | null) {
  const url = request.nextUrl;
  const scope = parseScopeParam(url.searchParams.get(SCOPE_PARAM));
  const requestHeaders = new Headers(request.headers);
  requestHeaders.delete(SCOPE_HEADER); // never trust a client-sent copy
  if (scope) requestHeaders.set(SCOPE_HEADER, formatScope(scope));
  const init = { request: { headers: forwardHeaders(request, requestHeaders) ?? requestHeaders } };
  const res = rewriteTo
    ? NextResponse.rewrite(new URL(`${rewriteTo}${url.search}`, url), init)
    : NextResponse.next(init);
  if (scope) {
    res.cookies.set(SCOPE_COOKIE, formatScope(scope), {
      httpOnly: true,
      sameSite: "lax",
      secure: hostConfigFromEnv().secure,
      path: "/",
      maxAge: SCOPE_COOKIE_MAX_AGE,
    });
    // The browser-written cookie it replaces (no SameSite/Secure/max-age).
    if (request.cookies.get(LEGACY_SCOPE_COOKIE)) res.cookies.delete(LEGACY_SCOPE_COOKIE);
  }
  return res;
}

function handleClient(request: NextRequest) {
  const url = request.nextUrl;
  const path = url.pathname;
  const hasSession = hasSessionCookie(request, "CLIENT");

  if (path === "/") {
    if (hasSession) {
      return redirectSameHost(request, "/dashboard");
    }
    return rewriteWith(request, new URL(`/c${url.search}`, url));
  }
  if (inList(path, PUBLIC_CLIENT)) {
    return rewriteWith(request, new URL(`/c${path}${url.search}`, url));
  }
  if (!hasSession) {
    return redirectSameHost(request, "/auth/login");
  }
  return rewriteWith(request, new URL(`/c${path}${url.search}`, url));
}

export const config = {
  // API routes pass through the host allow-list (DOM-002) but are never
  // rewritten. The multipart upload route is excluded so large receipts are not
  // buffered by the proxy body limit; it applies the same policy itself.
  matcher: ["/((?!api/tenant/upload/direct|_next/static|_next/image|favicon.ico|.*\\..*).*)"],
};
