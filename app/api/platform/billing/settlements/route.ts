import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/guards";
import { defineRoute } from "@/lib/api/define-route";
import { SETTLEMENT_STATUSES, listSettlements } from "@/lib/billing/settlements";

/** BIL-015: Yusr settlement statements, newest first, with how many need review. */
export const GET = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_BILLING_READ.key },
  query: z.object({
    status: z.enum(SETTLEMENT_STATUSES).optional(),
    cursor: z.string().max(64).optional(),
    limit: z.coerce.number().int().min(1).max(100).optional(),
  }),
  handler: async ({ query }) => listSettlements(query),
});
