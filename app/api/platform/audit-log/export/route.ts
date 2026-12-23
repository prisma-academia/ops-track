import { requirePlatformActor, PERMISSIONS } from "@/lib/auth/guards";
import { audit, requestMeta } from "@/lib/auth/audit";
import { handleError } from "@/lib/api/errors";
import { AuditFilter, auditCsv } from "@/lib/platform/audit-log";

/** CON-012: the filtered audit log as CSV. The export itself is audited. */
export async function GET(request: Request) {
  try {
    const actor = await requirePlatformActor(PERMISSIONS.PLATFORM_ACTIVITY_READ.key);
    const filter = AuditFilter.parse(Object.fromEntries(new URL(request.url).searchParams));
    const { csv, rows, truncated } = await auditCsv(filter);
    const meta = requestMeta(request);
    await audit({ actorType: "PLATFORM_USER", actorId: actor.userId, action: "audit.export", tenantId: null, targetType: "ActivityLog", after: { filter, rows, truncated }, ip: meta.ip, userAgent: meta.userAgent });
    const stamp = new Date().toISOString().slice(0, 10);
    return new Response(csv, {
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="opstrack-audit-${stamp}.csv"`,
        "cache-control": "no-store",
        "x-export-rows": String(rows),
        "x-export-truncated": String(truncated),
      },
    });
  } catch (e) {
    return handleError(e);
  }
}
