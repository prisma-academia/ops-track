import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/guards";
import { ALL_PLATFORM_PERMISSION_KEYS } from "@/lib/auth/permissions";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { requireEditablePlatformRoleTemplate, updatePlatformRoleTemplate } from "@/lib/platform/staff-admin";

const Body = z.object({
  name: z.string().min(1).max(80).optional(),
  permissions: z.array(z.string()).optional(),
});

/** Edits a template only; staff already given it keep their copied permissions (AGENTS.md). */
export const PATCH = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_ROLES_WRITE.key },
  body: Body,
  handler: async ({ actor, params, body, meta }) => {
    const id = params.id;
    const existing = await requireEditablePlatformRoleTemplate(id);
    const allowed = new Set<string>(ALL_PLATFORM_PERMISSION_KEYS);
    const cleaned = body.permissions?.filter((p) => allowed.has(p));
    const updated = await updatePlatformRoleTemplate(id, { name: body.name, permissions: cleaned });
    await audit({
      actorType: "PLATFORM_USER",
      actorId: actor.userId,
      action: "platform_role.update",
      tenantId: null,
      targetType: "RoleTemplate",
      targetId: id,
      before: { name: existing.name, permissions: existing.permissions } as object,
      after: { name: updated.name, permissions: updated.permissions } as object,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    return { role: updated };
  },
});
