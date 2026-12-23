import { PERMISSIONS } from "@/lib/auth/guards";
import { defineRoute } from "@/lib/api/define-route";
import { listCampaignMessages, MessageLogQuery } from "@/lib/comms/broadcast-log";

/** CON-006: one page of a broadcast's per-recipient log (filter by status, channel, person or workspace). */
export const GET = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_TENANTS_READ.key },
  query: MessageLogQuery,
  handler: async ({ params, query }) => listCampaignMessages(params.id, query),
});
