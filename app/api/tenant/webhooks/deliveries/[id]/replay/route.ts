import { defineRoute } from "@/lib/api/define-route";
import { WEBHOOK_SEND_LIMIT, replayDelivery } from "@/lib/webhooks/endpoints";
import { auditWebhook } from "@/lib/webhooks/audit";

/** ARCH-014: send a delivered or failed event again now (same event id and body, fresh signature). */
export const POST = defineRoute({
  auth: { kind: "tenant", ownerOnly: true, forbiddenMessage: "Only the workspace owner manages webhooks." },
  rateLimit: WEBHOOK_SEND_LIMIT,
  handler: async ({ actor, params, meta }) => {
    const r = await replayDelivery({ tenantId: actor.tenantId }, params.id);
    await auditWebhook(actor, meta, "webhook.delivery.replay", { type: "WebhookDelivery", id: params.id }, { before: r.before, after: { ok: r.outcome?.ok ?? false, statusCode: r.outcome?.statusCode ?? null } });
    return { outcome: r.outcome };
  },
});
