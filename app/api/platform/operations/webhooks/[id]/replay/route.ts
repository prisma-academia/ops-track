import { ok } from "@/lib/api/respond";
import { handleError } from "@/lib/api/errors";
import { DomainError } from "@/lib/api/domain-error";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { requirePlatformActor, PERMISSIONS } from "@/lib/auth/guards";
import { replayWebhookEvent } from "@/lib/ops/webhooks";
import { auditOps } from "@/lib/ops/audit";

/** CON-011: replay a stored inbound webhook that failed to process. Audited whether it works or not. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireCsrf(request);
    const { id } = await params;
    const actor = await requirePlatformActor(PERMISSIONS.PLATFORM_BILLING_WRITE.key);
    try {
      const r = await replayWebhookEvent(id);
      await auditOps(request, actor, "ops.webhook.replay", { type: "WebhookEvent", id }, { before: r.before, after: { outcome: r.outcome } });
      return ok({ outcome: r.outcome });
    } catch (err) {
      if (err instanceof DomainError && err.code === "replay_failed") {
        await auditOps(request, actor, "ops.webhook.replay", { type: "WebhookEvent", id }, { after: { outcome: "failed", error: err.message } });
      }
      throw err;
    }
  } catch (err) {
    return handleError(err);
  }
}
