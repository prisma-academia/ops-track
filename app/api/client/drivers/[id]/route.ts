import { defineRoute } from "@/lib/api/define-route";
import { clientPortalRepo, tenantScope } from "@/lib/db/repositories";

/** Remove a driver from the account (kept for history, marked inactive). */
export const DELETE = defineRoute({
  auth: { kind: "client", can: "fleet" },
  handler: async ({ actor, params }) => {
    await clientPortalRepo(tenantScope(), actor.clientId).deactivateDriver(params.id);
    return { success: true };
  },
});
