import { ok } from "@/lib/api/respond";
import { handleError, DomainError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { requirePlatformActor, PERMISSIONS } from "@/lib/auth/guards";
import { requeueDead } from "@/lib/outbox/relay";
import { drainSoon } from "@/lib/outbox/run";
import { auditBilling } from "@/lib/billing/console-audit";

/** ARCH-005: retry a dead-lettered outbox event (e.g. an e-mail that failed 8 times). */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireCsrf(request);
    const { id } = await params;
    const actor = await requirePlatformActor(PERMISSIONS.PLATFORM_BILLING_WRITE.key);
    if (!(await requeueDead(id))) throw new DomainError(409, "not_dead", "Only failed (dead) events can be retried.");
    await auditBilling(request, actor, "outbox.requeue", { type: "OutboxEvent", id });
    drainSoon();
    return ok({ requeued: true });
  } catch (err) {
    return handleError(err);
  }
}
