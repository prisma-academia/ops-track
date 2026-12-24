import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/guards";
import { defineRoute } from "@/lib/api/define-route";
import { DomainError } from "@/lib/api/domain-error";
import { COPY_MAX_IDS, copyTenantRows, findRestoreTarget } from "@/lib/db/tenant-restore";
import { auditOps } from "@/lib/ops/audit";

export const dynamic = "force-dynamic";

/**
 * OPS-008: tenant-level restore, step 2. Copies the chosen rows of one table
 * from the restored backup copy back into live (only the workspace's rows;
 * rows live still has are left alone).
 *
 * `dryRun: true` writes nothing and answers which rows would be copied (the
 * console screen always runs it first). A real copy needs a reason and the
 * workspace slug typed as `confirm` (400 `restore_confirmation_mismatch`).
 * Both are audited with the ids.
 */
export const POST = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_SETTINGS_WRITE.key },
  body: z
    .object({
      tenantId: z.string().trim().min(1).max(64),
      table: z.string().trim().min(1).max(63),
      ids: z.array(z.string().trim().min(1).max(64)).min(1).max(COPY_MAX_IDS),
      dryRun: z.boolean().default(false),
      reason: z.string().trim().min(5).max(500).optional(),
      confirm: z.string().trim().max(80).optional(),
    })
    .refine((b) => b.dryRun || !!b.reason, { message: "Say why these rows are being restored (at least 5 characters).", path: ["reason"] }),
  handler: async ({ request, actor, body }) => {
    const target = await findRestoreTarget(body.tenantId);
    if (!target || target.id !== body.tenantId) throw new DomainError(404, "not_found", "Workspace not found.");
    if (!body.dryRun && body.confirm?.toLowerCase() !== target.slug) {
      throw new DomainError(400, "restore_confirmation_mismatch", `Type the workspace address (${target.slug}) to confirm the copy.`);
    }
    const result = await copyTenantRows(body.tenantId, body.table, body.ids, { dryRun: body.dryRun });
    await auditOps(request, actor, body.dryRun ? "ops.tenant_restore.dry_run" : "ops.tenant_restore.copy", { type: "Tenant", id: body.tenantId, tenantId: body.tenantId }, {
      after: {
        ...(body.reason ? { reason: body.reason } : {}),
        table: result.table,
        requested: result.requested,
        foundInBackup: result.foundInBackup,
        [body.dryRun ? "wouldInsert" : "inserted"]: result.inserted,
        insertedIds: result.insertedIds,
      },
    });
    return result;
  },
});
