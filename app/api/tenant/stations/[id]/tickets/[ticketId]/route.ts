import { PERMISSIONS } from "@/lib/auth/guards";
import { defineRoute } from "@/lib/api/define-route";
import { withOriginStory } from "@/lib/tickets/ticket-service";
import { stationAssetsRepo, tenantScope } from "@/lib/db/repositories";

/** One of the station's tickets, with how it came about. */
export const GET = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_TICKETS_READ.key, module: "STATION" },
  handler: async ({ params }) => ({ ticket: withOriginStory(await stationAssetsRepo(tenantScope()).ticket(params.id, params.ticketId)) }),
});
