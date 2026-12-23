import { PERMISSIONS } from "@/lib/auth/guards";
import { defineRoute } from "@/lib/api/define-route";
import { getStationStockData } from "@/lib/queries/station-stock";

/** Stock across the workspace's stations (station or fleet readers). */
export const GET = defineRoute({
  auth: {
    kind: "tenant",
    module: "STATION",
    anyOf: [PERMISSIONS.TENANT_STATIONS_READ.key, PERMISSIONS.TENANT_FLEET_READ.key],
    forbiddenMessage: "You don't have permission to read station stock.",
  },
  handler: async ({ actor }) => getStationStockData(actor.tenantId),
});
