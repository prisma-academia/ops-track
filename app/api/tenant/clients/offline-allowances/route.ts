import { z } from "zod";
import { defineRoute } from "@/lib/api/define-route";
import { DISPENSE_AUTH } from "@/lib/commercial/dispense";
import { issueOfflineAllowances } from "@/lib/commercial/offline-allowance";

/**
 * COM-005 (`07` W5): signed per-vehicle allowances a station device caches
 * so it can fuel prepaid clients (switched on for offline) without a
 * connection. Each expires after a few hours; fetch again whenever online.
 */
export const GET = defineRoute({
  auth: { ...DISPENSE_AUTH, module: "STATION" },
  query: z.object({ stationId: z.string().trim().min(1).max(64) }),
  handler: async ({ actor, query }) => {
    const res = await issueOfflineAllowances(actor.tenantId, query.stationId);
    return res;
  },
});
