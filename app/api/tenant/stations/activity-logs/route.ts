import { PERMISSIONS } from "@/lib/auth/permissions";
import { defineRoute } from "@/lib/api/define-route";
import { allStationsActivity } from "@/lib/station/station-insights";

/**
 * GET /api/tenant/stations/activity-logs
 *
 * Returns activity logs scoped to the caller's allowed stations.
 * This is the "All Stations" counterpart to the single-station
 * endpoint at /api/tenant/stations/[id]/activity-logs.
 */
export const GET = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_STATIONS_READ.key, module: "STATION" },
  handler: async ({ actor, request }) => allStationsActivity(actor, request),
});
