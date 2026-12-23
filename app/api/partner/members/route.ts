import { z } from "zod";
import { RATE_PRESETS } from "@/lib/auth/rate-limit";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { TRANSPORTER_ROLES } from "@/lib/auth/transporter-actor";
import { inviteTransporterMember, listTransporterMembers } from "@/lib/fleet/transporter-portal/members";

/** FLT-012: the people with a portal login for this transporter. Every role can see who is on it. */
export const GET = defineRoute({
  auth: { kind: "transporter" },
  handler: async ({ actor }) => ({ members: await listTransporterMembers(actor.tenantId, actor.transporterId) }),
});

/** FLT-012: a portal admin invites a colleague; they set their own password from a one-time link. */
export const POST = defineRoute({
  auth: { kind: "transporter", can: "users" },
  rateLimit: RATE_PRESETS.OTP_REQUEST,
  body: z.object({ email: z.email().max(254), fullName: z.string().trim().min(2).max(120), phone: z.string().trim().max(32).nullish(), role: z.enum(TRANSPORTER_ROLES) }),
  status: 201,
  handler: async ({ actor, body, meta }) => {
    const member = await inviteTransporterMember({ tenantId: actor.tenantId, transporterId: actor.transporterId, byId: actor.userId, selfMemberId: actor.userId }, body);
    await audit({ module: "FLEET", actorType: "TRANSPORTER", actorId: actor.userId, tenantId: actor.tenantId, action: "transporter.member.invited", targetType: "TransporterMember", targetId: member.id, after: { transporterId: actor.transporterId, email: member.email, role: member.role }, ip: meta.ip, userAgent: meta.userAgent });
    return { member };
  },
});
