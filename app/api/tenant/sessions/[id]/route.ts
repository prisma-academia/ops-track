import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { endSession } from "@/lib/auth/session-list";

/** ID-003 (US-2.8): sign one of your sessions out (`id` is the handle from the list). An app install's session ends the whole device. */
export const DELETE = defineRoute({
  auth: { kind: "tenant" },
  idempotent: false,
  handler: async ({ actor, params, meta }) => {
    const result = await endSession({ userType: "TENANT", userId: actor.userId, tenantId: actor.tenantId }, params.id);
    await audit({ actorType: "TENANT_USER", actorId: actor.userId, tenantId: actor.tenantId, action: "auth.session_revoked", targetType: "TenantUser", targetId: actor.userId, after: result, ip: meta.ip, userAgent: meta.userAgent });
    return { revoked: true, ...result };
  },
});
