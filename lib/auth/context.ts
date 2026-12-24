import { classifyHost, hostConfigFromEnv, isReservedSubdomain, RESERVED_SUBDOMAINS, type HostClass } from "@/lib/hosts";

/** @deprecated use isReservedSubdomain / RESERVED_SUBDOMAINS from lib/hosts. */
export const RESERVED_SLUGS = RESERVED_SUBDOMAINS;

/**
 * Host context for the current request (todov1/22 §1).
 *
 * SEC-011: resolution fails closed. A missing host, an IP address, a foreign
 * domain or a reserved/nested subdomain is "unknown" and never "platform";
 * the platform console only answers on PLATFORM_HOST (default admin.<apex>).
 */
export type HostContext = HostClass;

export function resolveHost(host: string | null | undefined): HostContext {
  return classifyHost(host, hostConfigFromEnv());
}

export const SLUG_REGEX = /^[a-z0-9][a-z0-9-]{1,30}[a-z0-9]$/;

export function isValidSlug(slug: string): boolean {
  if (isReservedSubdomain(slug)) return false;
  return SLUG_REGEX.test(slug);
}

/**
 * Mobile/API clients name their workspace with `x-tenant-slug`. It is only
 * honoured on hosts that do not already carry an identity (api./account./
 * marketing), never to override a tenant or platform host.
 */
export function resolveTenantFromHeaders(
  host: string | null | undefined,
  xTenantSlug: string | null | undefined
): HostContext {
  const ctx = resolveHost(host);
  if (xTenantSlug && isValidSlug(xTenantSlug)) {
    if (ctx.mode === "api" || ctx.mode === "account" || ctx.mode === "marketing") {
      return { mode: "tenant", slug: xTenantSlug };
    }
    if (ctx.mode === "tenant" && ctx.slug === xTenantSlug) return ctx;
  }
  return ctx;
}
