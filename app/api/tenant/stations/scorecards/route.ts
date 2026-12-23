import { defineRoute } from "@/lib/api/define-route";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { resolveActiveOrgIdFromCookie } from "@/lib/auth/org-scope";
import { attendantScorecards, ScorecardQuery } from "@/lib/station/scorecards";

/**
 * STN-012: attendant scorecards for a period (default the last 30 days):
 * short/over, clean-shift rate, share of all shortages, litres per hour on
 * shift, with the reasons behind each number. Respects the scope chip.
 */
export const GET = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_SHIFTS_READ.key, module: "STATION" },
  query: ScorecardQuery,
  handler: async ({ actor, query }) => {
    const orgId = await resolveActiveOrgIdFromCookie(actor);
    return attendantScorecards({ tenantId: actor.tenantId, from: query.from, to: query.to, stationId: query.stationId ?? null, orgId });
  },
});
