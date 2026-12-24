import { PERMISSIONS } from "@/lib/auth/guards";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { endImpersonation } from "@/lib/platform/impersonation";

/** CON-012: stop a "view as" session. */
export const POST = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_TENANTS_WRITE.key },
  handler: async ({ actor, params, meta }) => {
    const row = await endImpersonation(params.id, actor);
    await audit({ actorType: "PLATFORM_USER", actorId: actor.userId, action: "impersonation.end", tenantId: row.tenantId, targetType: "ImpersonationLog", targetId: row.id, after: { endedAt: row.endedAt, endReason: row.endReason }, ip: meta.ip, userAgent: meta.userAgent });
    return row;
  },
});
