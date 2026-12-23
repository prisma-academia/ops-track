import { requirePlatformActor, PERMISSIONS } from "@/lib/auth/guards";
import { audit, requestMeta } from "@/lib/auth/audit";
import { ok } from "@/lib/api/respond";
import { handleError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { endImpersonation } from "@/lib/platform/impersonation";

/** CON-012: stop a "view as" session. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireCsrf(request);
    const actor = await requirePlatformActor(PERMISSIONS.PLATFORM_TENANTS_WRITE.key);
    const { id } = await params;
    const row = await endImpersonation(id, actor);
    const meta = requestMeta(request);
    await audit({ actorType: "PLATFORM_USER", actorId: actor.userId, action: "impersonation.end", tenantId: row.tenantId, targetType: "ImpersonationLog", targetId: row.id, after: { endedAt: row.endedAt, endReason: row.endReason }, ip: meta.ip, userAgent: meta.userAgent });
    return ok(row);
  } catch (e) {
    return handleError(e);
  }
}
