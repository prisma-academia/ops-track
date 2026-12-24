import { defineRoute } from "@/lib/api/define-route";
import { PERMISSIONS } from "@/lib/auth/guards";
import { requirePlatformStepUp } from "@/lib/auth/step-up";
import { CONSOLE, EndpointUpdateInput, deleteEndpoint, updateEndpoint } from "@/lib/webhooks/endpoints";
import { auditWebhook } from "@/lib/webhooks/audit";

/** ARCH-014: change an endpoint's URL, description or events, or pause / resume it (resuming clears a disable). */
export const PATCH = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_SETTINGS_WRITE.key },
  body: EndpointUpdateInput,
  handler: async ({ actor, body, params, meta }) => {
    // Pointing platform events at a new URL needs a fresh second factor.
    if (body.url !== undefined) await requirePlatformStepUp(actor.userId);
    const r = await updateEndpoint(CONSOLE, params.id, body);
    await auditWebhook(actor, meta, "webhook.endpoint.update", { type: "WebhookEndpoint", id: params.id }, { before: r.before, after: { url: r.endpoint.url, events: r.endpoint.events, status: r.endpoint.status, description: r.endpoint.description } });
    return { endpoint: r.endpoint };
  },
});

/** ARCH-014: remove an endpoint and its delivery log. */
export const DELETE = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_SETTINGS_WRITE.key },
  handler: async ({ actor, params, meta }) => {
    const before = await deleteEndpoint(CONSOLE, params.id);
    await auditWebhook(actor, meta, "webhook.endpoint.delete", { type: "WebhookEndpoint", id: params.id }, { before });
    return { deleted: true };
  },
});
