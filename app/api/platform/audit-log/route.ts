import { PERMISSIONS } from "@/lib/auth/guards";
import { ok } from "@/lib/api/respond";
import { defineRoute } from "@/lib/api/define-route";
import { AuditListQuery, listAudit } from "@/lib/platform/audit-log";

/** CON-012: platform audit log, filtered by actor, tenant, action and date. */
export const GET = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_ACTIVITY_READ.key },
  query: AuditListQuery,
  handler: async ({ query }) => {
    const { rows, nextCursor } = await listAudit(query);
    return ok(rows, { nextCursor });
  },
});
