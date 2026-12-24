import { PERMISSIONS } from "@/lib/auth/guards";
import { defineRoute } from "@/lib/api/define-route";
import { audit } from "@/lib/auth/audit";
import { openSupportSession } from "@/lib/auth/impersonation-session";
import { requirePlatformFreshCode } from "@/lib/auth/step-up";

/**
 * ID-008 (US-1.4): open the workspace for your own active support session.
 * Returns a single-use, 60-second hand-off link bound to this browser; the
 * workspace session it creates ends with the support session.
 * Q32: opening one that can make changes needs a super admin and a fresh code again.
 */
export const POST = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_TENANTS_WRITE.key },
  idempotent: false,
  handler: async ({ actor, params, meta }) => {
    const { id } = params as { id: string };
    const r = await openSupportSession(id, actor, meta.userAgent, new Date(), { beforeEdit: () => requirePlatformFreshCode(actor.userId) });
    await audit({ actorType: "PLATFORM_USER", actorId: actor.userId, tenantId: null, action: "impersonation.open", targetType: "ImpersonationLog", targetId: id, after: { viewAs: r.viewAsUserId, expiresAt: r.expiresAt, readOnly: r.readOnly }, impersonationId: id, ip: meta.ip, userAgent: meta.userAgent });
    return { url: r.url, expiresAt: r.expiresAt, readOnly: r.readOnly };
  },
});
