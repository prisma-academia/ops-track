import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/guards";
import { defineRoute } from "@/lib/api/define-route";
import { listApprovals } from "@/lib/platform/four-eyes";

export const dynamic = "force-dynamic";

const Query = z.object({
  status: z.enum(["PENDING", "EXECUTED", "REJECTED", "CANCELLED", "EXPIRED"]).optional(),
  tenantId: z.string().max(64).optional(),
  take: z.coerce.number().int().min(1).max(200).optional(),
});

/** CON-003: four-eyes requests, newest first. */
export const GET = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_TENANTS_READ.key },
  query: Query,
  handler: async ({ query }) => ({ approvals: await listApprovals(query) }),
});
