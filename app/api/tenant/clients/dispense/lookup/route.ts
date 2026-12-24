import { PERMISSIONS } from "@/lib/auth/guards";
import { defineRoute } from "@/lib/api/define-route";
import { lookupClientVehicles } from "@/lib/commercial/dispense-desk";

/** COM-002: client vehicles allowed at a station, by plate (?stationId=&query=), with the account's headroom and drivers. */
export const GET = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_CLIENTS_READ.key },
  handler: async ({ actor, request }) => {
    const q = new URL(request.url).searchParams;
    return lookupClientVehicles(actor.tenantId, q.get("stationId"), q.get("query")?.trim() || "");
  },
});
