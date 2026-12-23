import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/guards";
import { defineRoute } from "@/lib/api/define-route";
import { discardOutboxEvent } from "@/lib/ops/outbox";
import { auditOps } from "@/lib/ops/audit";

const Body = z.object({ reason: z.string().trim().min(3, "Say why it should not be delivered.").max(300) });

/** CON-011: give up on a failed queue item (it will never be delivered). Reason required. */
export const POST = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_SETTINGS_WRITE.key },
  body: Body,
  handler: async ({ request, actor, params, body: { reason } }) => {
    const id = params.id;
    const r = await discardOutboxEvent(id, reason, actor.userId);
    await auditOps(request, actor, "ops.outbox.discard", { type: "OutboxEvent", id, tenantId: r.before.tenantId }, { before: r.before, after: { status: "DISCARDED", reason } });
    return { discarded: true };
  },
});
