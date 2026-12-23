import { defineRoute } from "@/lib/api/define-route";
import { tenantTicketDetail } from "@/lib/support/desk";

/** CON-009: one ticket and its conversation (internal staff notes are never included). */
export const GET = defineRoute({
  auth: { kind: "tenant" },
  handler: async ({ actor, params }) => tenantTicketDetail(actor, params.id),
});
