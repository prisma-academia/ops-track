import { z } from "zod";
import { RATE_PRESETS } from "@/lib/auth/rate-limit";
import { audit } from "@/lib/auth/audit";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { defineRoute } from "@/lib/api/define-route";
import { TRANSPORTER_ROLES } from "@/lib/auth/transporter-actor";
import { inviteTransporterMember, listTransporterMembers } from "@/lib/fleet/transporter-portal/members";

/** FLT-012: the transporter's portal logins, for fleet staff. */
export const GET = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_FLEET_TRUCKS_READ.key, module: "FLEET" },
  handler: async ({ actor, params }) => ({ members: await listTransporterMembers(actor.tenantId, params.id) }),
});

/** FLT-012: give someone at the transporter a portal login; they set their password from a one-time e-mail link. */
export const POST = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_FLEET_TRUCKS_WRITE.key, module: "FLEET" },
  rateLimit: RATE_PRESETS.OTP_REQUEST,
  body: z.object({ email: z.email().max(254), fullName: z.string().trim().min(2).max(120), phone: z.string().trim().max(32).nullish(), role: z.enum(TRANSPORTER_ROLES) }),
  status: 201,
  handler: async ({ actor, body, params, meta }) => {
    const member = await inviteTransporterMember({ tenantId: actor.tenantId, transporterId: params.id, byId: actor.userId, selfMemberId: null }, body);
    await audit({ module: "FLEET", actorType: "TENANT_USER", actorId: actor.userId, tenantId: actor.tenantId, action: "transporter.member.invited", targetType: "TransporterMember", targetId: member.id, after: { transporterId: params.id, email: member.email, role: member.role }, ip: meta.ip, userAgent: meta.userAgent });
    return { member };
  },
});
