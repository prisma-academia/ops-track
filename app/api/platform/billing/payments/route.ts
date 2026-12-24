import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/guards";
import { defineRoute } from "@/lib/api/define-route";
import { ATTEMPT_STATUSES, listPayments } from "@/lib/billing/console-invoices";

export const dynamic = "force-dynamic";

const Query = z.object({
  q: z.string().max(120).optional(),
  status: z.enum(ATTEMPT_STATUSES).optional(),
  cursor: z.string().max(64).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

/** CON-004: Yusr payment attempts (invoice payments and credit top-ups) across workspaces. */
export const GET = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_BILLING_READ.key },
  query: Query,
  handler: async ({ query }) => listPayments(query),
});
