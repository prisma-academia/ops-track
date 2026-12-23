import { requirePlatformActor, PERMISSIONS } from "@/lib/auth/guards";
import { audit, requestMeta } from "@/lib/auth/audit";
import { ok } from "@/lib/api/respond";
import { handleError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { ImpersonationQuery, StartImpersonation, listImpersonations, notifyImpersonationStart, startImpersonation } from "@/lib/platform/impersonation";
import { logger } from "@/lib/logger";

/** CON-012: who viewed which workspace, when and why. */
export async function GET(request: Request) {
  try {
    await requirePlatformActor(PERMISSIONS.PLATFORM_ACTIVITY_READ.key);
    const q = ImpersonationQuery.parse(Object.fromEntries(new URL(request.url).searchParams));
    return ok(await listImpersonations(q));
  } catch (e) {
    return handleError(e);
  }
}

/** Records the start of a support "view as" session (reason required, 30 minutes at most). */
export async function POST(request: Request) {
  try {
    await requireCsrf(request);
    const actor = await requirePlatformActor(PERMISSIONS.PLATFORM_TENANTS_WRITE.key);
    const body = StartImpersonation.parse(await request.json());
    const meta = requestMeta(request);
    const row = await startImpersonation(actor.userId, body, meta);
    await audit({ actorType: "PLATFORM_USER", actorId: actor.userId, action: "impersonation.start", tenantId: row.tenantId, targetType: "ImpersonationLog", targetId: row.id, after: { targetUserId: row.targetUserId, reason: row.reason, readOnly: row.readOnly, expiresAt: row.expiresAt }, ip: meta.ip, userAgent: meta.userAgent });
    // CON-012: tell the workspace owners (never blocks the session; failures are logged).
    const notice = await notifyImpersonationStart(row).catch((err) => {
      logger.warn({ err, impersonationId: row.id }, "impersonation notice failed");
      return { notified: 0 };
    });
    return ok({ ...row, ownersNotified: notice.notified }, undefined, 201);
  } catch (e) {
    return handleError(e);
  }
}
