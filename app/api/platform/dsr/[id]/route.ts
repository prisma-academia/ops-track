import { PERMISSIONS } from "@/lib/auth/guards";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { DsrAction, actOnDsr, getDsr } from "@/lib/platform/dsr";

/** CON-012: one request, its history, and where the person's records are. */
export const GET = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_ACTIVITY_READ.key },
  handler: async ({ params }) => getDsr(params.id),
});

/** Start, verify identity, complete, reject, assign or add a note. */
export const PATCH = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_TENANTS_WRITE.key },
  body: DsrAction,
  handler: async ({ actor, params, body, meta }) => {
    const id = params.id;
    const { before, after } = await actOnDsr(id, actor.userId, body);
    await audit({ actorType: "PLATFORM_USER", actorId: actor.userId, action: `dsr.${body.action}`, tenantId: after.tenantId, targetType: "DataSubjectRequest", targetId: id, before: { status: before.status }, after: { status: after.status, identityVerified: !!after.identityVerifiedAt, assignedToId: after.assignedToId }, ip: meta.ip, userAgent: meta.userAgent });
    return after;
  },
});
