import { PERMISSIONS } from "@/lib/auth/permissions";
import { defineRoute } from "@/lib/api/define-route";
import { stationActivity } from "@/lib/station/station-insights";

/** One station's activity log (?action=&date=&from=&to=&userId=&status=, ?page= or ?cursor=). */
export const GET = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_STATIONS_READ.key, module: "STATION" },
  handler: async ({ actor, params, request }) => stationActivity(actor, params.id, request),
});
