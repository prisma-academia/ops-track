import { PERMISSIONS } from "@/lib/auth/guards";
import { requirePlatformStepUp } from "@/lib/auth/step-up";
import { disableMfa } from "@/lib/auth/mfa";
import { cutAccess } from "@/lib/auth/offboard";
import { assertCanActOnUser } from "@/lib/auth/grant-policy";
import { audit } from "@/lib/auth/audit";
import { DomainError } from "@/lib/api/errors";
import { defineRoute } from "@/lib/api/define-route";
import { requirePlatformUser } from "@/lib/platform/staff-admin";

/** ID-005: reset a colleague's authenticator (lost phone). Signs them out; they enrol again. */
export const DELETE = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_USERS_WRITE.key },
  handler: async ({ actor, params, meta }) => {
    await requirePlatformStepUp(actor.userId);
    const user = await requirePlatformUser(params.id);
    if (user.id === actor.userId) throw new DomainError(409, "self_forbidden", "Use your own security page to change your authenticator.");
    assertCanActOnUser({
      actor: { userId: actor.userId, privileged: actor.isSuperAdmin, held: actor.permissions },
      target: { id: user.id, privileged: user.isSuperAdmin, permissions: user.permissions },
      action: "reset two-step sign-in",
    });
    await disableMfa(user.id);
    await cutAccess("PLATFORM", user.id);
    await audit({
      actorType: "PLATFORM_USER",
      actorId: actor.userId,
      action: "platform_user.mfa_reset",
      tenantId: null,
      targetType: "PlatformUser",
      targetId: user.id,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    return { reset: true };
  },
});
