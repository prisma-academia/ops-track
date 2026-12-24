import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/guards";
import { defineRoute } from "@/lib/api/define-route";
import { COPY_MAX_IDS, copyTenantRows } from "@/lib/db/tenant-restore";
import { auditOps } from "@/lib/ops/audit";

export const dynamic = "force-dynamic";

/**
 * OPS-008: tenant-level restore, step 2. Copies the chosen rows of one table
 * from the restored backup copy back into live (only the workspace's rows;
 * rows live still has are left alone). Needs a reason; audited with the ids.
 */
export const POST = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_SETTINGS_WRITE.key },
  body: z.object({
    tenantId: z.string().trim().min(1).max(64),
    table: z.string().trim().min(1).max(63),
    ids: z.array(z.string().trim().min(1).max(64)).min(1).max(COPY_MAX_IDS),
    reason: z.string().trim().min(5).max(500),
  }),
  handler: async ({ request, actor, body }) => {
    const result = await copyTenantRows(body.tenantId, body.table, body.ids);
    await auditOps(request, actor, "ops.tenant_restore.copy", { type: "Tenant", id: body.tenantId, tenantId: body.tenantId }, {
      after: { reason: body.reason, table: result.table, requested: result.requested, foundInBackup: result.foundInBackup, inserted: result.inserted, insertedIds: result.insertedIds },
    });
    return result;
  },
});
