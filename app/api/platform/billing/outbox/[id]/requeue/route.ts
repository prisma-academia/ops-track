import { DomainError } from "@/lib/api/errors";
import { PERMISSIONS } from "@/lib/auth/guards";
import { defineRoute } from "@/lib/api/define-route";
import { requeueDead } from "@/lib/outbox/relay";
import { drainSoon } from "@/lib/outbox/run";
import { auditBilling } from "@/lib/billing/console-audit";

/** ARCH-005: retry a dead-lettered outbox event (e.g. an e-mail that failed 8 times). */
export const POST = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_BILLING_WRITE.key },
  handler: async ({ request, actor, params }) => {
    if (!(await requeueDead(params.id))) throw new DomainError(409, "not_dead", "Only failed (dead) events can be retried.");
    await auditBilling(request, actor, "outbox.requeue", { type: "OutboxEvent", id: params.id });
    drainSoon();
    return { requeued: true };
  },
});
