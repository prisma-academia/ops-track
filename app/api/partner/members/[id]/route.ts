import { z } from "zod";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { TRANSPORTER_ROLES } from "@/lib/auth/transporter-actor";
import { updateTransporterMember } from "@/lib/fleet/transporter-portal/members";

/** FLT-012: a portal admin changes a colleague's role or switches their login on or off (never their own). */
export const PATCH = defineRoute({
  auth: { kind: "transporter", can: "users" },
  body: z.object({ role: z.enum(TRANSPORTER_ROLES).optional(), active: z.boolean().optional() }).refine((b) => b.role !== undefined || b.active !== undefined, "Send a role or active."),
  handler: async ({ actor, body, params, meta }) => {
    const id = params.id;
    const { before, after } = await updateTransporterMember({ tenantId: actor.tenantId, transporterId: actor.transporterId, byId: actor.userId, selfMemberId: actor.userId }, id, body);
    await audit({ module: "FLEET", actorType: "TRANSPORTER", actorId: actor.userId, tenantId: actor.tenantId, action: "transporter.member.updated", targetType: "TransporterMember", targetId: id, before: { role: before.role, status: before.status }, after: { role: after.role, status: after.status }, ip: meta.ip, userAgent: meta.userAgent });
    return { member: after };
  },
});
