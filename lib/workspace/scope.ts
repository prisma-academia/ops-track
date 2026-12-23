/**
 * UX-003: the scope chip (Org ▸ Station ▸ All, `todov1/11` §3.2).
 *
 * The scope is set in the URL (`?scope=station:<id>`, `?scope=org:<id>` or
 * `?scope=all`). The proxy checks the shape and remembers it in a server-set
 * cookie (HttpOnly, SameSite=Lax, Secure on https, 30 days), so links without
 * the parameter keep the choice. The server then checks the id against what
 * the person may see (`resolveWorkspaceScope`). This replaces the
 * `active-station-id` cookie the browser used to write itself; that cookie is
 * still read as a fallback so nobody loses their choice on deploy.
 *
 * Pure (no Next imports): shared by the proxy, server code and the client chip.
 */

export const SCOPE_PARAM = "scope";
export const SCOPE_COOKIE = "ot_scope";
/** Request header the proxy sets so the same render sees a just-chosen scope. */
export const SCOPE_HEADER = "x-ot-scope";
/** Pre-UX-003 cookie written by the browser (bare station or organisation id). */
export const LEGACY_SCOPE_COOKIE = "active-station-id";
export const SCOPE_COOKIE_MAX_AGE = 60 * 60 * 24 * 30;

export type WorkspaceScope =
  | { kind: "all" }
  | { kind: "org"; id: string }
  | { kind: "station"; id: string }
  /** Legacy bare id: a station or an organisation, resolved on the server. */
  | { kind: "id"; id: string };

const ID = /^[A-Za-z0-9_-]{1,64}$/;

export function parseScope(raw: string | null | undefined): WorkspaceScope | null {
  if (!raw) return null;
  const value = raw.trim();
  if (value === "all") return { kind: "all" };
  const colon = value.indexOf(":");
  if (colon === -1) return ID.test(value) ? { kind: "id", id: value } : null;
  const kind = value.slice(0, colon);
  const id = value.slice(colon + 1);
  if (!ID.test(id)) return null;
  if (kind === "org" || kind === "station") return { kind, id };
  return null;
}

/** Only the explicit forms are accepted from the URL (no bare ids). */
export function parseScopeParam(raw: string | null | undefined): WorkspaceScope | null {
  const scope = parseScope(raw);
  return scope && scope.kind !== "id" ? scope : null;
}

export function formatScope(scope: WorkspaceScope): string {
  if (scope.kind === "all") return "all";
  if (scope.kind === "id") return scope.id;
  return `${scope.kind}:${scope.id}`;
}

/** The bare id older code expects (`"all"` for no filter). */
export function scopeId(scope: WorkspaceScope | null): string {
  if (!scope || scope.kind === "all") return "all";
  return scope.id;
}

/** Same URL with the scope parameter set (keeps every other parameter). */
export function hrefWithScope(pathname: string, search: string, scope: WorkspaceScope): string {
  const params = new URLSearchParams(search);
  params.set(SCOPE_PARAM, formatScope(scope));
  // A list's page number belongs to the old scope.
  params.delete("page");
  return `${pathname}?${params.toString()}`;
}

/**
 * Server-side check of a requested scope against what the person may see.
 * Returns the scope to use: the requested one when allowed, otherwise the
 * default (first assigned station for people with assigned stations, else
 * all). Same rules the station layout applied to the old cookie.
 */
export function validateScope(
  requested: WorkspaceScope | null,
  ctx: {
    stations: { id: string; organizationId: string | null }[];
    orgs: { id: string }[];
    lockedOrgId: string | null;
    hasAssignedStations: boolean;
  },
): Exclude<WorkspaceScope, { kind: "id" }> {
  const stationOk = (id: string) => {
    const s = ctx.stations.find((x) => x.id === id);
    return !!s && (!ctx.lockedOrgId || s.organizationId === ctx.lockedOrgId);
  };
  const orgOk = (id: string) =>
    ctx.lockedOrgId ? id === ctx.lockedOrgId : ctx.orgs.some((o) => o.id === id);

  if (requested) {
    // "All" means everything this person may see (their stations, their org).
    if (requested.kind === "all") return requested;
    if (requested.kind === "station" && stationOk(requested.id)) return requested;
    if (requested.kind === "org" && orgOk(requested.id)) return requested;
    if (requested.kind === "id") {
      if (stationOk(requested.id)) return { kind: "station", id: requested.id };
      if (orgOk(requested.id)) return { kind: "org", id: requested.id };
    }
  }
  if (ctx.hasAssignedStations && ctx.stations[0]) return { kind: "station", id: ctx.stations[0].id };
  return { kind: "all" };
}
