import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/guards";
import { defineRoute } from "@/lib/api/define-route";
import { revenueReport } from "@/lib/billing/revenue-report";

/** CON-004: revenue report: MRR by plan now, and month by month invoiced, collected and MRR movement. */
export const GET = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_BILLING_READ.key },
  query: z.object({ months: z.coerce.number().int().min(1).max(36).optional() }),
  handler: async ({ query }) => revenueReport({ months: query.months }),
});
