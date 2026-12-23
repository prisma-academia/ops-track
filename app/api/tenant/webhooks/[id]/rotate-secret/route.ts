import { defineRoute } from "@/lib/api/define-route";
import { rotateSecret } from "@/lib/webhooks/endpoints";
import { auditWebhook } from "@/lib/webhooks/audit";

/**
 * ARCH-014: new signing secret (shown once). The old one keeps signing next to
 * it for 24 hours. Not idempotent: the replay store must never hold a secret.
 */
export const POST = defineRoute({
  auth: { kind: "tenant", ownerOnly: true, forbiddenMessage: "Only the workspace owner manages webhooks." },
  idempotent: false,
  handler: async ({ actor, params, meta }) => {
    const r = await rotateSecret({ tenantId: actor.tenantId }, params.id);
    await auditWebhook(actor, meta, "webhook.endpoint.rotate_secret", { type: "WebhookEndpoint", id: params.id }, { after: { secretHint: r.secretHint, previousValidUntil: r.previousValidUntil } });
    return r;
  },
});
