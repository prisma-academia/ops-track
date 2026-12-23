import { z } from "zod";
import { audit } from "@/lib/auth/audit";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { defineRoute } from "@/lib/api/define-route";
import { TRANSPORTER_ROLES } from "@/lib/auth/transporter-actor";
import { updateTransporterMember } from "@/lib/fleet/transporter-portal/members";

/** FLT-012: change a transporter portal login's role or switch it on or off (sessions end at once). */
export const PATCH = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_FLEET_TRUCKS_WRITE.key, module: "FLEET" },
  body: z.object({ role: z.enum(TRANSPORTER_ROLES).optional(), active: z.boolean().optional() }).refine((b) => b.role !== undefined || b.active !== undefined, "Send a role or active."),
  handler: async ({ actor, body, params, meta }) => {
    const { before, after } = await updateTransporterMember({ tenantId: actor.tenantId, transporterId: params.id, byId: actor.userId, selfMemberId: null }, params.memberId, body);
    await audit({ module: "FLEET", actorType: "TENANT_USER", actorId: actor.userId, tenantId: actor.tenantId, action: "transporter.member.updated", targetType: "TransporterMember", targetId: params.memberId, before: { role: before.role, status: before.status }, after: { role: after.role, status: after.status }, ip: meta.ip, userAgent: meta.userAgent });
    return { member: after };
  },
});
