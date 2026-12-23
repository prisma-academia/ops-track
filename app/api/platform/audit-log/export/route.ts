import { PERMISSIONS } from "@/lib/auth/guards";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { AuditFilter, auditCsv } from "@/lib/platform/audit-log";

/** CON-012: the filtered audit log as CSV. The export itself is audited. */
export const GET = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_ACTIVITY_READ.key },
  query: AuditFilter,
  handler: async ({ actor, query: filter, meta }) => {
    const { csv, rows, truncated } = await auditCsv(filter);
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
  },
});
