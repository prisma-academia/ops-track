import { defineRoute } from "@/lib/api/define-route";
import { PERMISSIONS } from "@/lib/auth/guards";
import { requirePlatformStepUp } from "@/lib/auth/step-up";
import { CONSOLE, rotateSecret } from "@/lib/webhooks/endpoints";
import { auditWebhook } from "@/lib/webhooks/audit";

/**
 * ARCH-014: new signing secret for a console endpoint (step-up required; shown
 * once). The old one keeps signing next to it for 24 hours. Not idempotent:
 * the replay store must never hold a secret.
 */
export const POST = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_SETTINGS_WRITE.key },
  idempotent: false,
  handler: async ({ actor, params, meta }) => {
    await requirePlatformStepUp(actor.userId);
    const r = await rotateSecret(CONSOLE, params.id);
    await auditWebhook(actor, meta, "webhook.endpoint.rotate_secret", { type: "WebhookEndpoint", id: params.id }, { after: { secretHint: r.secretHint, previousValidUntil: r.previousValidUntil } });
    return r;
  },
});
