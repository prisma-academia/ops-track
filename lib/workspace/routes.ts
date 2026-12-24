/**
 * UX-003: workspace route map (`todov1/11` §3.2).
 *
 * The tenant workspace is organised in lenses: `/admin/command/*`,
 * `/admin/station/*`, `/admin/fleet/*`, `/admin/finance/*` and
 * `/admin/workspace/*`. Most pages still live at their old place in `app/`
 * (fleet pages at the `/admin` root, finance pages under fleet or station).
 * Instead of moving ~100 page folders at once, the proxy:
 *
 *   - redirects an old URL to its new one (301, bookmarks and the mobile
 *     app's deep links keep working), and
 *   - rewrites the new URL to the page that serves it today.
 *
 * When a page folder is later moved to its new place, drop its entry here.
 * Pure (no Next imports) so it is unit-testable and safe in the proxy.
 */

/** UX-004: where a tenant user lands after signing in (the role home, "Today"). */
export const TENANT_HOME = "/admin/command/today";

export type RouteAlias = {
  /** New public URL prefix (what users see). */
  canonical: string;
  /** Where the page lives in `app/` today. */
  physical: string;
  /** Only this exact path, not sub-paths. */
  exact?: boolean;
  /** Use a temporary redirect (the target may still change). */
  temporary?: boolean;
};

/** Fleet pages that moved from the `/admin` root to `/admin/fleet`. */
const FLEET_SEGMENTS = [
  "orders",
  "dispatch",
  "transports",
  "deliveries",
  "trucks",
  "drivers",
  "depots",
  "places",
  "suppliers",
  "transporters",
  "customers",
  "parties",
  "reports",
  "fleet-pnl-report",
  "station-performance",
  "assets",
  "templates",
  "fleet-settings",
  "users",
  "role-templates",
  "profile",
  "unauthorized",
  // FLT-008 / FLT-009
  "exposure",
  "lane-analytics",
  // FLT-007 follow-up: fleet documents register
  "compliance",
] as const;

export const ROUTE_ALIASES: readonly RouteAlias[] = [
  // Fleet overview. Temporary: `/admin` is the post-login landing page and
  // may become the role home ("Today") later, so browsers must not cache it.
  { canonical: "/admin/fleet", physical: "/admin", exact: true, temporary: true },
  ...FLEET_SEGMENTS.map((seg) => ({ canonical: `/admin/fleet/${seg}`, physical: `/admin/${seg}` })),

  // Command lens. Today, Command Center and Exceptions are real pages under
  // `app/admin/(workspace)/command` (UX-004: every tenant, fleet-only too),
  // so they only need the redirects below.
  { canonical: "/admin/command/approvals", physical: "/admin/station/day-review" },

  // Finance lens.
  { canonical: "/admin/finance/ledger", physical: "/admin/ledger" },
  { canonical: "/admin/finance/payments", physical: "/admin/payments" },
  { canonical: "/admin/finance/bank-accounts", physical: "/admin/bank-accounts" },
  { canonical: "/admin/finance/expenses", physical: "/admin/station/expenses" },
  { canonical: "/admin/finance/invoices", physical: "/admin/station/clients/invoices" },
  { canonical: "/admin/finance/collections", physical: "/admin/station/clients/collections" },
  { canonical: "/admin/finance/profit-and-loss", physical: "/admin/station/profit-and-loss" },
  { canonical: "/admin/finance/close", physical: "/admin/station/month-end" },
  { canonical: "/admin/finance/owner-drawings", physical: "/admin/station/owner-drawings" },

  // Workspace (shared, once). Settings, Billing, AI assistant, Activity and
  // Notifications are real pages under `app/admin/(workspace)`, so they only
  // need the redirects below.
  { canonical: "/admin/workspace/organizations", physical: "/admin/organizations" },
];

/** Old URLs that only redirect (the new URL is a real route). */
export const ROUTE_REDIRECTS: readonly RouteAlias[] = [
  { canonical: "/admin/workspace/settings", physical: "/admin/settings" },
  { canonical: "/admin/command/today", physical: "/admin/station/today" },
  { canonical: "/admin/command/center", physical: "/admin/station/command" },
  { canonical: "/admin/command/exceptions", physical: "/admin/station/exceptions" },
  // UX-003 follow-up: Billing and the AI assistant moved under the (workspace) shell.
  { canonical: "/admin/workspace/billing", physical: "/admin/billing" },
  { canonical: "/admin/workspace/ai", physical: "/admin/ai" },
  // UX-003 follow-up: the fleet and station Activity and Notifications pages
  // are one Workspace page each, with a module tab (`?module=`). Exact: the
  // old pages had no sub-pages.
  { canonical: "/admin/workspace/activity?module=FLEET", physical: "/admin/activity", exact: true },
  { canonical: "/admin/workspace/activity?module=FLEET", physical: "/admin/fleet/activity", exact: true },
  { canonical: "/admin/workspace/activity?module=STATION", physical: "/admin/station/activity", exact: true },
  { canonical: "/admin/workspace/notifications?module=FLEET", physical: "/admin/notifications", exact: true },
  { canonical: "/admin/workspace/notifications?module=FLEET", physical: "/admin/fleet/notifications", exact: true },
  { canonical: "/admin/workspace/notifications?module=STATION", physical: "/admin/station/notifications", exact: true },
];

function matchPrefix(path: string, prefix: string, exact?: boolean): string | null {
  if (path === prefix) return "";
  if (exact) return null;
  if (path.startsWith(`${prefix}/`)) return path.slice(prefix.length);
  return null;
}

/** Longest prefix first, so `/admin/station/clients/invoices` beats `/admin/station/clients`. */
function bestMatch(
  path: string,
  list: readonly RouteAlias[],
  key: "canonical" | "physical",
): { alias: RouteAlias; rest: string } | null {
  let best: { alias: RouteAlias; rest: string } | null = null;
  for (const alias of list) {
    const rest = matchPrefix(path, alias[key], alias.exact);
    if (rest === null) continue;
    if (!best || alias[key].length > best.alias[key].length) best = { alias, rest };
  }
  return best;
}

export type WorkspaceRedirect = { location: string; permanent: boolean };

/**
 * New URL for an old one, or null. `pathname` only; the caller keeps the
 * query string.
 */
export function workspaceRedirect(pathname: string): WorkspaceRedirect | null {
  const hit = bestMatch(pathname, [...ROUTE_ALIASES, ...ROUTE_REDIRECTS], "physical");
  if (!hit) return null;
  // A physical path that is itself the canonical form of a longer alias
  // (e.g. `/admin/station/clients` is not moved, only `/invoices` is) is
  // handled by the longest-prefix rule above.
  return { location: `${hit.alias.canonical}${hit.rest}`, permanent: !hit.alias.temporary };
}

/** Where a new URL is served from today, or null when it is a real route. */
export function workspaceRewrite(pathname: string): string | null {
  const hit = bestMatch(pathname, ROUTE_ALIASES, "canonical");
  if (!hit) return null;
  return `${hit.alias.physical}${hit.rest}`;
}

/**
 * `location` plus an original `?query#hash` suffix. A few redirect targets
 * carry their own query (`?module=FLEET`); its keys win over the original's.
 */
export function mergeQuery(location: string, suffix: string): string {
  if (!suffix) return location;
  const hashAt = suffix.indexOf("#");
  const search = hashAt === -1 ? suffix : suffix.slice(0, hashAt);
  const hash = hashAt === -1 ? "" : suffix.slice(hashAt);
  const qAt = location.indexOf("?");
  if (qAt === -1) return `${location}${search}${hash}`;
  const params = new URLSearchParams(location.slice(qAt + 1));
  for (const [k, v] of new URLSearchParams(search.startsWith("?") ? search.slice(1) : search)) {
    if (!params.has(k)) params.append(k, v);
  }
  return `${location.slice(0, qAt)}?${params.toString()}${hash}`;
}

/** Canonical form of any workspace href (old or new). Leaves other hrefs alone. */
export function canonicalHref(href: string): string {
  const q = href.search(/[?#]/);
  const path = q === -1 ? href : href.slice(0, q);
  const suffix = q === -1 ? "" : href.slice(q);
  const r = workspaceRedirect(path);
  return r ? mergeQuery(r.location, suffix) : href;
}
