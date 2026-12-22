import { prisma } from "@/lib/db/client";
import { requirePlatformActor, PERMISSIONS } from "@/lib/auth/guards";
import { requirePlatformStepUp } from "@/lib/auth/step-up";
import { disableMfa } from "@/lib/auth/mfa";
import { cutAccess } from "@/lib/auth/offboard";
import { assertCanActOnUser } from "@/lib/auth/grant-policy";
import { audit, requestMeta } from "@/lib/auth/audit";
import { ok } from "@/lib/api/respond";
import { handleError, DomainError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";

/** ID-005: reset a colleague's authenticator (lost phone). Signs them out; they enrol again. */
export async function DELETE(request: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    await requireCsrf(request);
    const actor = await requirePlatformActor(PERMISSIONS.PLATFORM_USERS_WRITE.key);
    await requirePlatformStepUp(actor.userId);
    const { id } = await ctx.params;
    const user = await prisma.platformUser.findUnique({ where: { id } });
    if (!user) throw new DomainError(404, "not_found", "User not found.");
    if (user.id === actor.userId) throw new DomainError(409, "self_forbidden", "Use your own security page to change your authenticator.");
    assertCanActOnUser({
      actor: { userId: actor.userId, privileged: actor.isSuperAdmin, held: actor.permissions },
      target: { id: user.id, privileged: user.isSuperAdmin, permissions: user.permissions },
      action: "reset two-step sign-in",
    });
    await disableMfa(user.id);
    await cutAccess("PLATFORM", user.id);
    const meta = requestMeta(request);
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
    return ok({ reset: true });
  } catch (e) {
    return handleError(e);
  }
}
