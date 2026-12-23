import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { endSession } from "@/lib/auth/session-list";

/** FLT-012 follow-up: sign one of this portal login's sessions out. */
export const DELETE = defineRoute({
  auth: { kind: "transporter" },
  idempotent: false,
  handler: async ({ actor, params, meta }) => {
    const result = await endSession({ userType: "TRANSPORTER", userId: actor.userId, tenantId: actor.tenantId }, params.id);
    await audit({ module: "FLEET", actorType: "TRANSPORTER", actorId: actor.userId, tenantId: actor.tenantId, action: "auth.session_revoked", targetType: "TransporterMember", targetId: actor.userId, after: result, ip: meta.ip, userAgent: meta.userAgent });
    return { revoked: true, ...result };
  },
});
