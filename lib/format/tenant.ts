import { cache } from "react";
import { inTenantContext } from "@/lib/db/page-context";
import { getTenantPolicy } from "@/lib/tenant/policy";
import { DEFAULT_FORMAT_PREFS, formatterFor, type FormatPrefs } from "./index";

/**
 * UX-007: a tenant's display preferences (currency, time zone) from the
 * policy in force now (TEN-003). Server only; memoised per request so a
 * layout and its pages share one lookup. Binds the tenant context itself, so
 * layouts can call it before a page guard has run.
 */
export const tenantFormatPrefs = cache(async (tenantId: string): Promise<FormatPrefs> => {
  try {
    const policy = await inTenantContext(tenantId, () => getTenantPolicy(tenantId));
    return { currency: policy.currency, timeZone: policy.timezone };
  } catch (err) {
    // Formatting must not take a page down; fall back to the defaults.
    console.error("tenantFormatPrefs: policy lookup failed", err);
    return DEFAULT_FORMAT_PREFS;
  }
});

/** The bound formatters for a tenant (server components). */
export async function tenantFormatter(tenantId: string) {
  return formatterFor(await tenantFormatPrefs(tenantId));
}
