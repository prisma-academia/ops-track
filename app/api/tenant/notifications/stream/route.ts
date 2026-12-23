import { defineRoute } from "@/lib/api/define-route";
import { inboxEventStream } from "@/lib/notifications/live";

export const dynamic = "force-dynamic";

/**
 * NOT-006: Server-Sent Events with the signed-in user's unread inbox count.
 * Sends `count` at once and again whenever the inbox changes (Redis pub/sub
 * across instances); a comment line every 25 s keeps proxies from closing
 * it. The stream ends after 10 minutes and the browser reconnects.
 */
export const GET = defineRoute({
  auth: { kind: "tenant" },
  handler: async ({ actor, request }) => inboxEventStream({ tenantId: actor.tenantId, userId: actor.userId }, request.signal),
});
