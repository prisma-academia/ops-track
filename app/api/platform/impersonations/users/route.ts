import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/guards";
import { defineRoute } from "@/lib/api/define-route";
import { supportSessionUsers } from "@/lib/platform/impersonation";

/** Q32: who a support session can act as in a workspace (active users, e-mails masked). */
export const GET = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_TENANTS_WRITE.key },
  query: z.object({ tenantId: z.string().min(1).max(100) }),
  handler: async ({ query }) => supportSessionUsers(query.tenantId),
});
