import { defineRoute } from "@/lib/api/define-route";
import { EndpointInput, availableEvents, createEndpoint, listEndpoints } from "@/lib/webhooks/endpoints";
import { auditWebhook } from "@/lib/webhooks/audit";

/** ARCH-014: the workspace's outbound webhook endpoints and the events they may subscribe to (owner only). */
export const GET = defineRoute({
  auth: { kind: "tenant", ownerOnly: true, forbiddenMessage: "Only the workspace owner manages webhooks." },
  handler: async ({ actor }) => {
    const owner = { tenantId: actor.tenantId };
    return { endpoints: await listEndpoints(owner), events: availableEvents(owner) };
  },
});

/**
 * ARCH-014: register an endpoint. The signing secret is in this response only.
 * Not idempotent on purpose: the replay store must never hold the secret.
 */
export const POST = defineRoute({
  auth: { kind: "tenant", ownerOnly: true, forbiddenMessage: "Only the workspace owner manages webhooks." },
  body: EndpointInput,
  status: 201,
  idempotent: false,
  handler: async ({ actor, body, meta }) => {
    const r = await createEndpoint({ tenantId: actor.tenantId }, body, actor.userId);
    await auditWebhook(actor, meta, "webhook.endpoint.create", { type: "WebhookEndpoint", id: r.endpoint.id }, { after: { url: r.endpoint.url, events: r.endpoint.events } });
    return r;
  },
});
