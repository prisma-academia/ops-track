import { PERMISSIONS } from "@/lib/auth/guards";
import { audit } from "@/lib/auth/audit";
import { requirePlatformStepUp } from "@/lib/auth/step-up";
import { defineRoute } from "@/lib/api/define-route";
import { currentPlatformSessionId, revokeStaffSession, RevokeStaffSessionInput } from "@/lib/platform/staff-sessions";

/** CON-001 / CON-012: the one route that signs a staff session out (Settings and Security & audit) (users:write and a fresh two-step check; only an owner signs out an owner). */
export const POST = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_USERS_WRITE.key },
  body: RevokeStaffSessionInput,
  handler: async ({ actor, body, meta }) => {
    await requirePlatformStepUp(actor.userId); // ID-005
    const r = await revokeStaffSession(actor, body.handle, await currentPlatformSessionId());
    await audit({
      actorType: "PLATFORM_USER",
      actorId: actor.userId,
      tenantId: null,
      action: "platform_session.revoke",
      targetType: "PlatformUser",
      targetId: r.userId,
      after: { sessionHandle: body.handle, sessionIp: r.ip, reason: body.reason ?? null },
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    return { revoked: true };
  },
});
