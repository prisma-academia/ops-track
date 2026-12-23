import type { MetadataRoute } from "next";
import { classifyHost, originFor, type HostConfig } from "@/lib/hosts";

/**
 * PLAT-004: SEO files for the public site. Pure functions over the host map
 * (no Next request APIs) so they are unit-testable; `app/robots.ts` and
 * `app/sitemap.ts` pass in the request host and the runtime config.
 *
 * Only the marketing host (apex / www, or the platform host in the legacy
 * layout where it is the apex) is indexable. Tenant workspaces, the console,
 * the account hub and the API tell crawlers to stay out entirely: they are
 * sign-in surfaces, and a tenant's subdomain must not show up in search.
 */

/** Public marketing pages that exist today, with how often they change. */
export const MARKETING_PAGES: readonly { path: string; changeFrequency: "weekly" | "monthly"; priority: number }[] = [
  { path: "/", changeFrequency: "weekly", priority: 1 },
  { path: "/demo", changeFrequency: "monthly", priority: 0.8 },
  // The documents behind them are published in the console (CON-014).
  { path: "/terms", changeFrequency: "monthly", priority: 0.3 },
  { path: "/privacy", changeFrequency: "monthly", priority: 0.3 },
];

export function isIndexableHost(host: string | null | undefined, cfg: HostConfig): boolean {
  const c = classifyHost(host, cfg);
  return c.mode === "marketing" || (c.mode === "platform" && cfg.platformHost === cfg.apex);
}

export function robotsFor(host: string | null | undefined, cfg: HostConfig): MetadataRoute.Robots {
  if (!isIndexableHost(host, cfg)) {
    return { rules: { userAgent: "*", disallow: "/" } };
  }
  const origin = originFor.marketing(cfg);
  return {
    rules: {
      userAgent: "*",
      allow: MARKETING_PAGES.map((p) => p.path),
      disallow: ["/api/", "/auth/", "/admin/", "/c/", "/maintenance", "/unknown-tenant"],
    },
    sitemap: `${origin}/sitemap.xml`,
    host: origin,
  };
}

export function sitemapFor(host: string | null | undefined, cfg: HostConfig): MetadataRoute.Sitemap {
  if (!isIndexableHost(host, cfg)) return [];
  const origin = originFor.marketing(cfg);
  return MARKETING_PAGES.map((p) => ({ url: `${origin}${p.path === "/" ? "" : p.path}`, changeFrequency: p.changeFrequency, priority: p.priority }));
}
