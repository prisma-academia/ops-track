import { defineRoute } from "@/lib/api/define-route";
import { EndpointUpdateInput, deleteEndpoint, updateEndpoint } from "@/lib/webhooks/endpoints";
import { auditWebhook } from "@/lib/webhooks/audit";

/** ARCH-014: change an endpoint's URL, description or events, or pause / resume it (resuming clears a disable). */
export const PATCH = defineRoute({
  auth: { kind: "tenant", ownerOnly: true, forbiddenMessage: "Only the workspace owner manages webhooks." },
  body: EndpointUpdateInput,
  handler: async ({ actor, body, params, meta }) => {
    const r = await updateEndpoint({ tenantId: actor.tenantId }, params.id, body);
    await auditWebhook(actor, meta, "webhook.endpoint.update", { type: "WebhookEndpoint", id: params.id }, { before: r.before, after: { url: r.endpoint.url, events: r.endpoint.events, status: r.endpoint.status, description: r.endpoint.description } });
    return { endpoint: r.endpoint };
  },
});

/** ARCH-014: remove an endpoint and its delivery log. */
export const DELETE = defineRoute({
  auth: { kind: "tenant", ownerOnly: true, forbiddenMessage: "Only the workspace owner manages webhooks." },
  handler: async ({ actor, params, meta }) => {
    const before = await deleteEndpoint({ tenantId: actor.tenantId }, params.id);
    await auditWebhook(actor, meta, "webhook.endpoint.delete", { type: "WebhookEndpoint", id: params.id }, { before });
    return { deleted: true };
  },
});
