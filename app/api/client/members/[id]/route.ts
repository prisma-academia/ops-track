import { z } from "zod";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { MEMBER_ROLES, updateMember } from "@/lib/client-portal/members";

/** COM-003: change a member's role, or switch their login off or back on (their sessions end at once). */
export const PATCH = defineRoute({
  auth: { kind: "client", can: "users" },
  body: z.object({ role: z.enum(MEMBER_ROLES).optional(), active: z.boolean().optional() }).refine((b) => b.role !== undefined || b.active !== undefined, { message: "Send a role or active." }),
  handler: async ({ actor, body, params, meta }) => {
    const { before, after } = await updateMember(actor, params.id, body);
    await audit({ actorType: "CLIENT", actorId: actor.loginId, tenantId: actor.tenantId, action: "client.member.updated", targetType: "ClientMember", targetId: params.id, before: { role: before.role, status: before.status }, after: { role: after.role, status: after.status }, ip: meta.ip, userAgent: meta.userAgent });
    return { member: after };
  },
});
