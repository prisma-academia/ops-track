import { defineRoute } from "@/lib/api/define-route";
import { PERMISSIONS } from "@/lib/auth/guards";
import { requirePlatformStepUp } from "@/lib/auth/step-up";
import { CONSOLE, EndpointInput, availableEvents, createEndpoint, listEndpoints } from "@/lib/webhooks/endpoints";
import { auditWebhook } from "@/lib/webhooks/audit";

/** ARCH-014: console webhook endpoints (platform events such as billing notices) and the events they may subscribe to. */
export const GET = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_ACTIVITY_READ.key },
  handler: async () => ({ endpoints: await listEndpoints(CONSOLE), events: availableEvents(CONSOLE) }),
});

/**
 * ARCH-014: register a console endpoint (step-up required). The signing secret
 * is in this response only. Not idempotent: the replay store must never hold it.
 */
export const POST = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_SETTINGS_WRITE.key },
  body: EndpointInput,
  status: 201,
  idempotent: false,
  handler: async ({ actor, body, meta }) => {
    await requirePlatformStepUp(actor.userId);
    const r = await createEndpoint(CONSOLE, body, actor.userId);
    await auditWebhook(actor, meta, "webhook.endpoint.create", { type: "WebhookEndpoint", id: r.endpoint.id }, { after: { url: r.endpoint.url, events: r.endpoint.events } });
    return r;
  },
});
