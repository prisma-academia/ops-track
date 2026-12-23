import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/guards";
import { defineRoute } from "@/lib/api/define-route";
import { operationsOverview } from "@/lib/ops/overview";

/** CON-011: queue health, scheduled jobs, webhook log, switches and maintenance. */
export const GET = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_ACTIVITY_READ.key },
  query: z.object({ webhooks: z.string().optional() }),
  handler: async ({ query }) => {
    const filter = query.webhooks;
    return operationsOverview({ webhookFilter: filter === "failed" || filter === "waiting" || filter === "processed" ? filter : "all" });
  },
});
