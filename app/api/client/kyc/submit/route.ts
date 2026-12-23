import { defineRoute } from "@/lib/api/define-route";
import { actOnAccount } from "@/lib/commercial/onboarding";

/** COM-001: send the application to the tenant for review (all required documents first). */
export const POST = defineRoute({
  auth: { kind: "client" },
  handler: async ({ actor }) => {
    const client = await actOnAccount({ tenantId: actor.tenantId, clientId: actor.clientId, action: "submit", actorId: actor.clientId });
    return { accountStage: client.accountStage };
  },
});
