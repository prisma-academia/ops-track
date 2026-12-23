import { defineRoute } from "@/lib/api/define-route";
import { getDelivery } from "@/lib/webhooks/endpoints";

/** ARCH-014: one delivery with the body that was sent and every attempt (status, time, response excerpt). */
export const GET = defineRoute({
  auth: { kind: "tenant", ownerOnly: true, forbiddenMessage: "Only the workspace owner manages webhooks." },
  handler: async ({ actor, params }) => ({ delivery: await getDelivery({ tenantId: actor.tenantId }, params.id) }),
});
