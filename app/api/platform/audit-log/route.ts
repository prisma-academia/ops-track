import { requirePlatformActor, PERMISSIONS } from "@/lib/auth/guards";
import { ok } from "@/lib/api/respond";
import { handleError } from "@/lib/api/errors";
import { AuditListQuery, listAudit } from "@/lib/platform/audit-log";

/** CON-012: platform audit log, filtered by actor, tenant, action and date. */
export async function GET(request: Request) {
  try {
    await requirePlatformActor(PERMISSIONS.PLATFORM_ACTIVITY_READ.key);
    const q = AuditListQuery.parse(Object.fromEntries(new URL(request.url).searchParams));
    const { rows, nextCursor } = await listAudit(q);
    return ok(rows, { nextCursor });
  } catch (e) {
    return handleError(e);
  }
}
