import { defineRoute } from "@/lib/api/define-route";
import { PERMISSIONS } from "@/lib/auth/guards";
import { CONSOLE, DeliveryQuery, listDeliveries } from "@/lib/webhooks/endpoints";

/** ARCH-014: the delivery log, newest first (filter by endpoint, status, event type; cursor paging). */
export const GET = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_ACTIVITY_READ.key },
  query: DeliveryQuery,
  handler: async ({ query }) => listDeliveries(CONSOLE, query),
});
