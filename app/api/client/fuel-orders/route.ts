import { defineRoute } from "@/lib/api/define-route";
import { clientPortalRepo, tenantScope } from "@/lib/db/repositories";

/** COM-002: fills waiting for the client admin, then the latest ones. */
export const GET = defineRoute({
  auth: { kind: "client" },
  handler: async ({ actor }) => clientPortalRepo(tenantScope(), actor.clientId).fuelOrders(),
});
