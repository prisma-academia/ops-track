import { requirePlatformActor, PERMISSIONS } from "@/lib/auth/guards";
import { audit, requestMeta } from "@/lib/auth/audit";
import { ok } from "@/lib/api/respond";
import { handleError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { DsrAction, actOnDsr, getDsr } from "@/lib/platform/dsr";

type Ctx = { params: Promise<{ id: string }> };

/** CON-012: one request, its history, and where the person's records are. */
export async function GET(_request: Request, { params }: Ctx) {
  try {
    await requirePlatformActor(PERMISSIONS.PLATFORM_ACTIVITY_READ.key);
    return ok(await getDsr((await params).id));
  } catch (e) {
    return handleError(e);
  }
}

/** Start, verify identity, complete, reject, assign or add a note. */
export async function PATCH(request: Request, { params }: Ctx) {
  try {
    await requireCsrf(request);
    const actor = await requirePlatformActor(PERMISSIONS.PLATFORM_TENANTS_WRITE.key);
    const { id } = await params;
    const body = DsrAction.parse(await request.json());
    const { before, after } = await actOnDsr(id, actor.userId, body);
    const meta = requestMeta(request);
    await audit({ actorType: "PLATFORM_USER", actorId: actor.userId, action: `dsr.${body.action}`, tenantId: after.tenantId, targetType: "DataSubjectRequest", targetId: id, before: { status: before.status }, after: { status: after.status, identityVerified: !!after.identityVerifiedAt, assignedToId: after.assignedToId }, ip: meta.ip, userAgent: meta.userAgent });
    return ok(after);
  } catch (e) {
    return handleError(e);
  }
}
