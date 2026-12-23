import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { endSession } from "@/lib/auth/session-list";

/** ID-003 (US-2.8): sign one of your sessions out. */
export const DELETE = defineRoute({
  auth: { kind: "client" },
  idempotent: false,
  handler: async ({ actor, params, meta }) => {
    const result = await endSession({ userType: "CLIENT", userId: actor.clientId, tenantId: actor.tenantId }, params.id);
    await audit({ actorType: "CLIENT", actorId: actor.clientId, tenantId: actor.tenantId, action: "auth.session_revoked", targetType: "Client", targetId: actor.clientId, after: result, ip: meta.ip, userAgent: meta.userAgent });
    return { revoked: true, ...result };
  },
});
