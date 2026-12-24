import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/guards";
import { requirePlatformStepUp } from "@/lib/auth/step-up";
import { ALL_PLATFORM_PERMISSION_KEYS } from "@/lib/auth/permissions";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { assertCanChangeGrants } from "@/lib/auth/grant-policy";
import { requirePlatformRoleTemplate, requirePlatformUser, setPlatformUserPermissions } from "@/lib/platform/staff-admin";

/** Copies the template's permissions at assignment; later template edits do not propagate (AGENTS.md). */
export const POST = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_USERS_WRITE.key },
  body: z.object({ roleTemplateId: z.string().min(1) }),
  handler: async ({ actor, params, body: { roleTemplateId }, meta }) => {
    await requirePlatformStepUp(actor.userId); // ID-005
    const id = params.id;
    const target = await requirePlatformUser(id);
    const role = await requirePlatformRoleTemplate(roleTemplateId);
    const allowed = new Set<string>(ALL_PLATFORM_PERMISSION_KEYS);
    const perms = role.permissions.filter((p) => allowed.has(p));
    const before = target.permissions;
    assertCanChangeGrants({
      actor: { userId: actor.userId, privileged: actor.isSuperAdmin, held: actor.permissions },
      targetId: target.id,
      targetPrivileged: target.isSuperAdmin,
      before,
      after: perms,
    });
    await setPlatformUserPermissions(id, perms, target.isSuperAdmin, role.id); // ID-007: recorded for role drift
    await audit({
      actorType: "PLATFORM_USER",
      actorId: actor.userId,
      action: "platform_user.apply_role",
      tenantId: null,
      targetType: "PlatformUser",
      targetId: id,
      before: { permissions: before } as object,
      after: { permissions: perms, role: role.name } as object,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    return { permissions: perms };
  },
});
