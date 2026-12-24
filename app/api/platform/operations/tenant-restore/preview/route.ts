import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/guards";
import { defineRoute } from "@/lib/api/define-route";
import { tenantRestorePreview } from "@/lib/db/tenant-restore";
import { auditOps } from "@/lib/ops/audit";

export const dynamic = "force-dynamic";

/**
 * OPS-008: tenant-level restore, step 1. Per table, the workspace's rows in
 * the restored backup copy (RESTORE_DRILL_DATABASE_URL) and the ids live no
 * longer has. Read only on both databases; audited, because it reads a
 * workspace's data.
 */
export const POST = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_SETTINGS_WRITE.key },
  body: z.object({
    tenantId: z.string().trim().min(1).max(64),
    tables: z.array(z.string().trim().min(1).max(63)).max(100).optional(),
  }),
  handler: async ({ request, actor, body }) => {
    const preview = await tenantRestorePreview(body.tenantId, { tables: body.tables });
    await auditOps(request, actor, "ops.tenant_restore.preview", { type: "Tenant", id: body.tenantId, tenantId: body.tenantId }, {
      after: { tables: preview.tables.filter((t) => t.missingInLive > 0).map((t) => ({ table: t.table, missing: t.missingInLive })) },
    });
    return preview;
  },
});
