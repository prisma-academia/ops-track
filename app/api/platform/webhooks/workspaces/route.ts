import { defineRoute } from "@/lib/api/define-route";
import { PERMISSIONS } from "@/lib/auth/guards";
import { SupportEndpointQuery, listWorkspaceEndpointsForSupport } from "@/lib/webhooks/support";

/**
 * ARCH-014 follow-up: read-only support view of workspace webhook endpoints
 * (health, last failure; never secrets or bodies). Filter by workspace or by
 * "attention" (disabled or failing).
 */
export const GET = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_ACTIVITY_READ.key },
  query: SupportEndpointQuery,
  handler: async ({ query }) => listWorkspaceEndpointsForSupport(query),
});
