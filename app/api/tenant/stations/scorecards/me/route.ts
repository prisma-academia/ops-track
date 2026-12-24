import { z } from "zod";
import { defineRoute } from "@/lib/api/define-route";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { zBusinessDate } from "@/lib/shared/time";
import { myScorecard } from "@/lib/station/scorecards";

/**
 * Q26 follow-up ("my card"): the signed-in attendant's own scorecard for a
 * period (default the last 30 days). Anyone who can read shifts sees their
 * own card only; colleagues' cards stay with day approvers and owners.
 */
export const GET = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_SHIFTS_READ.key, module: "STATION" },
  query: z.object({ from: zBusinessDate().optional(), to: zBusinessDate().optional() }),
  handler: async ({ actor, query }) => myScorecard({ tenantId: actor.tenantId, userId: actor.userId, from: query.from, to: query.to }),
});
