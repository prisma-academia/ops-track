import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/guards";
import { requirePlatformStepUp } from "@/lib/auth/step-up";
import { ALL_PLATFORM_PERMISSION_KEYS } from "@/lib/auth/permissions";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { assertCanChangeGrants } from "@/lib/auth/grant-policy";
import { requirePlatformUser, setPlatformUserPermissions } from "@/lib/platform/staff-admin";

export const PATCH = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_USERS_WRITE.key },
  body: z.object({ permissions: z.array(z.string()) }),
  handler: async ({ actor, params, body, meta }) => {
    await requirePlatformStepUp(actor.userId); // ID-005
    const id = params.id;
    const target = await requirePlatformUser(id);
    const allowed = new Set<string>(ALL_PLATFORM_PERMISSION_KEYS);
    const cleaned = body.permissions.filter((p) => allowed.has(p));
    const before = target.permissions;
    assertCanChangeGrants({
      actor: { userId: actor.userId, privileged: actor.isSuperAdmin, held: actor.permissions },
      targetId: target.id,
      targetPrivileged: target.isSuperAdmin,
      before,
      after: cleaned,
    });
    await setPlatformUserPermissions(id, cleaned, target.isSuperAdmin);
    await audit({
      actorType: "PLATFORM_USER",
      actorId: actor.userId,
      action: "platform_user.update_permissions",
      tenantId: null,
      targetType: "PlatformUser",
      targetId: id,
      before: { permissions: before } as object,
      after: { permissions: cleaned } as object,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    return { permissions: cleaned };
  },
});
