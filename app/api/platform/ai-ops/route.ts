import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/guards";
import { defineRoute } from "@/lib/api/define-route";
import { AI_OPS_MAX_DAYS, aiOpsOverview } from "@/lib/platform/ai-ops";

/** CON-013: AI usage and cost per workspace, feature, model and day, with plan credits and pause state. */
export const GET = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_ACTIVITY_READ.key },
  query: z.object({ days: z.coerce.number().int().min(1).max(AI_OPS_MAX_DAYS).optional() }),
  handler: async ({ query }) => aiOpsOverview({ days: query.days }),
});
