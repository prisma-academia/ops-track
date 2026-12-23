import { ok } from "@/lib/api/respond";
import { handleError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { requirePlatformActor, PERMISSIONS } from "@/lib/auth/guards";
import { retryOutboxEvent } from "@/lib/ops/outbox";
import { drainSoon } from "@/lib/outbox/run";
import { auditOps } from "@/lib/ops/audit";

/** CON-011: retry a failed queue item now. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireCsrf(request);
    const { id } = await params;
    const actor = await requirePlatformActor(PERMISSIONS.PLATFORM_SETTINGS_WRITE.key);
    const r = await retryOutboxEvent(id);
    await auditOps(request, actor, "ops.outbox.retry", { type: "OutboxEvent", id, tenantId: r.before.tenantId }, { before: r.before, after: { mode: r.mode } });
    drainSoon();
    return ok({ retried: true, mode: r.mode });
  } catch (err) {
    return handleError(err);
  }
}
