import { defineRoute } from "@/lib/api/define-route";
import { PERMISSIONS } from "@/lib/auth/guards";
import { CONSOLE, WEBHOOK_SEND_LIMIT, sendTestEvent } from "@/lib/webhooks/endpoints";
import { auditWebhook } from "@/lib/webhooks/audit";

/** ARCH-014: send a signed webhook.test event now and return the receiver's answer. */
export const POST = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_SETTINGS_WRITE.key },
  rateLimit: WEBHOOK_SEND_LIMIT,
  handler: async ({ actor, params, meta }) => {
    const r = await sendTestEvent(CONSOLE, params.id);
    await auditWebhook(actor, meta, "webhook.endpoint.test", { type: "WebhookEndpoint", id: params.id }, { after: { deliveryId: r.deliveryId, ok: r.outcome?.ok ?? false, statusCode: r.outcome?.statusCode ?? null } });
    return r;
  },
});
