import { DomainError } from "@/lib/api/domain-error";
import { PERMISSIONS } from "@/lib/auth/guards";
import { defineRoute } from "@/lib/api/define-route";
import { replayWebhookEvent } from "@/lib/ops/webhooks";
import { auditOps } from "@/lib/ops/audit";

/** CON-011: replay a stored inbound webhook that failed to process. Audited whether it works or not. */
export const POST = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_BILLING_WRITE.key },
  handler: async ({ request, actor, params }) => {
    const id = params.id;
    try {
      const r = await replayWebhookEvent(id);
      await auditOps(request, actor, "ops.webhook.replay", { type: "WebhookEvent", id }, { before: r.before, after: { outcome: r.outcome } });
      return { outcome: r.outcome };
    } catch (err) {
      if (err instanceof DomainError && err.code === "replay_failed") {
        await auditOps(request, actor, "ops.webhook.replay", { type: "WebhookEvent", id }, { after: { outcome: "failed", error: err.message } });
      }
      throw err;
    }
  },
});
