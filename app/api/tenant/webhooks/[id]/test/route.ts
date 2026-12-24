import { defineRoute } from "@/lib/api/define-route";
import { WEBHOOK_SEND_LIMIT, sendTestEvent } from "@/lib/webhooks/endpoints";
import { auditWebhook } from "@/lib/webhooks/audit";

/** ARCH-014: send a signed webhook.test event now and return the receiver's answer. */
export const POST = defineRoute({
  auth: { kind: "tenant", ownerOnly: true, forbiddenMessage: "Only the workspace owner manages webhooks." },
  rateLimit: WEBHOOK_SEND_LIMIT,
  handler: async ({ actor, params, meta }) => {
    const r = await sendTestEvent({ tenantId: actor.tenantId }, params.id);
    await auditWebhook(actor, meta, "webhook.endpoint.test", { type: "WebhookEndpoint", id: params.id }, { after: { deliveryId: r.deliveryId, ok: r.outcome?.ok ?? false, statusCode: r.outcome?.statusCode ?? null } });
    return r;
  },
});
