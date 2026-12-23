import { defineRoute } from "@/lib/api/define-route";
import { actOnAccount } from "@/lib/commercial/onboarding";
import { notifyApplicationSubmitted } from "@/lib/commercial/onboarding-notify";

/** COM-001: send the application to the tenant for review (all required documents first). Staff who approve clients are told. */
export const POST = defineRoute({
  auth: { kind: "client", can: "account" },
  handler: async ({ actor }) => {
    const client = await actOnAccount({ tenantId: actor.tenantId, clientId: actor.clientId, action: "submit", actorId: actor.clientId });
    await notifyApplicationSubmitted(actor.tenantId, actor.clientId);
    return { accountStage: client.accountStage };
  },
});
