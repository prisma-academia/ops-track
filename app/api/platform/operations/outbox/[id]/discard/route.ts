import { z } from "zod";
import { ok } from "@/lib/api/respond";
import { handleError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { requirePlatformActor, PERMISSIONS } from "@/lib/auth/guards";
import { discardOutboxEvent } from "@/lib/ops/outbox";
import { auditOps } from "@/lib/ops/audit";

const Body = z.object({ reason: z.string().trim().min(3, "Say why it should not be delivered.").max(300) });

/** CON-011: give up on a failed queue item (it will never be delivered). Reason required. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireCsrf(request);
    const { id } = await params;
    const actor = await requirePlatformActor(PERMISSIONS.PLATFORM_SETTINGS_WRITE.key);
    const { reason } = Body.parse(await request.json().catch(() => ({})));
    const r = await discardOutboxEvent(id, reason, actor.userId);
    await auditOps(request, actor, "ops.outbox.discard", { type: "OutboxEvent", id, tenantId: r.before.tenantId }, { before: r.before, after: { status: "DISCARDED", reason } });
    return ok({ discarded: true });
  } catch (err) {
    return handleError(err);
  }
}
