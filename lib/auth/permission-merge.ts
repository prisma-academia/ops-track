/**
 * D-70 (ID-001): one permission catalogue for web and mobile.
 *
 * Before, the mobile app had its own `mobile.tenant.*` keys and the server
 * mapped them onto web keys at check time. Now every grant is a plain
 * `tenant.*` key that applies on every surface. Migration
 * `20261223000500_merge_mobile_permissions` rewrites stored grants; this
 * module is the same mapping in code, used
 *   - when a user's grants are loaded (anything not yet migrated still works),
 *   - when grants are written (an old client sending mobile keys), and
 *   - to keep sending the old keys to the current mobile app until it updates.
 */
export const MOBILE_TO_CANONICAL: Readonly<Record<string, readonly string[]>> = {
  "mobile.tenant.dippings:read": ["tenant.dippings:read"],
  "mobile.tenant.dippings:write": ["tenant.dippings:read", "tenant.dippings:write"],
  "mobile.tenant.reports:read": ["tenant.reports:read"],
  "mobile.tenant.reports:write": ["tenant.reports:read", "tenant.reports:write"],
  "mobile.tenant.shifts:read": ["tenant.shifts:read"],
  "mobile.tenant.shifts:write": ["tenant.shifts:read", "tenant.shifts:write"],
  "mobile.tenant.expenses:read": ["tenant.expenses:read"],
  "mobile.tenant.expenses:write": ["tenant.expenses:read", "tenant.expenses:write"],
  "mobile.tenant.tickets:read": ["tenant.tickets:read"],
  "mobile.tenant.tickets:write": ["tenant.tickets:read", "tenant.tickets:write"],
  "mobile.tenant.attendants:read": ["tenant.attendants:read"],
  "mobile.tenant.attendants:write": ["tenant.attendants:read", "tenant.attendants:write"],
  "mobile.tenant.waybills:read": ["tenant.waybills:read"],
  "mobile.tenant.waybills:write": ["tenant.waybills:read", "tenant.waybills:write"],
  "mobile.tenant.notifications:read": ["tenant.notifications:read"],
  "mobile.tenant.station-info:update": ["tenant.station-info:update"],
};

/** Any mobile grant used to unlock these reads (the app's home, prices and client lists); kept so no one loses them. */
export const IMPLIED_BY_ANY_MOBILE = ["tenant.stations:read", "tenant.prices:read", "tenant.bank-accounts:read", "tenant.clients:read"] as const;

/** Stored grants → canonical keys: mobile keys translated, implied reads added, duplicates removed. */
export function canonicalPermissions(keys: readonly string[]): string[] {
  const out = new Set<string>();
  let hadMobile = false;
  for (const k of keys) {
    const mapped = MOBILE_TO_CANONICAL[k];
    if (mapped) { hadMobile = true; mapped.forEach((m) => out.add(m)); }
    else if (k.startsWith("mobile.tenant.")) hadMobile = true; // unknown old key: dropped, but still implies the reads
    else out.add(k);
  }
  if (hadMobile) IMPLIED_BY_ANY_MOBILE.forEach((k) => out.add(k));
  return [...out].sort();
}

const CANONICAL_TO_MOBILE: Record<string, string[]> = {};
for (const [mobile, canon] of Object.entries(MOBILE_TO_CANONICAL)) {
  const main = canon[canon.length - 1]; // the key the mobile grant is named after
  (CANONICAL_TO_MOBILE[main] ??= []).push(mobile);
}

/** The old mobile keys the current app checks, worked out from canonical grants. Drop once the app reads tenant.* keys. */
export function legacyMobileKeys(keys: readonly string[]): string[] {
  const out = new Set<string>();
  for (const k of keys) for (const m of CANONICAL_TO_MOBILE[k] ?? []) out.add(m);
  // A writer also sees the read screen in the app.
  for (const m of [...out]) if (m.endsWith(":write")) out.add(m.replace(/:write$/, ":read"));
  return [...out].sort();
}

/** What to send an app as the user's permissions: canonical keys plus the old ones it still understands. */
export function permissionsForClients(keys: readonly string[]): string[] {
  const canon = canonicalPermissions(keys);
  return [...canon, ...legacyMobileKeys(canon)];
}

/**
 * ID-001: permission modules the Station app also reads (the targets of the old
 * mobile keys). Role editors tag these, since a grant now applies on the web
 * and in the app alike. Pure; safe in client components.
 */
export const STATION_APP_MODULES: ReadonlySet<string> = new Set(
  Object.values(MOBILE_TO_CANONICAL)
    .flat()
    .map((k) => k.slice(0, k.indexOf(":"))),
);
