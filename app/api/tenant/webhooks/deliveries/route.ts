import { defineRoute } from "@/lib/api/define-route";
import { DeliveryQuery, listDeliveries } from "@/lib/webhooks/endpoints";

/** ARCH-014: the delivery log, newest first (filter by endpoint, status, event type; cursor paging). */
export const GET = defineRoute({
  auth: { kind: "tenant", ownerOnly: true, forbiddenMessage: "Only the workspace owner manages webhooks." },
  query: DeliveryQuery,
  handler: async ({ actor, query }) => listDeliveries({ tenantId: actor.tenantId }, query),
});
