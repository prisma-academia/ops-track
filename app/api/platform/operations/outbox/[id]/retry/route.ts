import { PERMISSIONS } from "@/lib/auth/guards";
import { defineRoute } from "@/lib/api/define-route";
import { retryOutboxEvent } from "@/lib/ops/outbox";
import { drainSoon } from "@/lib/outbox/run";
import { auditOps } from "@/lib/ops/audit";

/** CON-011: retry a failed queue item now. */
export const POST = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_SETTINGS_WRITE.key },
  handler: async ({ request, actor, params }) => {
    const id = params.id;
    const r = await retryOutboxEvent(id);
    await auditOps(request, actor, "ops.outbox.retry", { type: "OutboxEvent", id, tenantId: r.before.tenantId }, { before: r.before, after: { mode: r.mode } });
    drainSoon();
    return { retried: true, mode: r.mode };
  },
});
