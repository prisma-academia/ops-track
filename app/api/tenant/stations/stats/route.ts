import { PERMISSIONS } from "@/lib/auth/guards";
import { defineRoute } from "@/lib/api/define-route";
import { stationStats } from "@/lib/station/station-insights";

/** Stations dashboard: stock, sales against the previous period, waybill remaining and sold (?stationId=&productType=&from=&to=). */
export const GET = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_STATIONS_READ.key, module: "STATION" },
  handler: async ({ actor, request }) => stationStats(actor, request),
});
