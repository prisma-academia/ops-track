import { z } from "zod";
import { RATE_PRESETS } from "@/lib/auth/rate-limit";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { inviteMember, listMembers, MEMBER_ROLES } from "@/lib/client-portal/members";

/** COM-003 (US-11.6): the people on this client account. Every role can see who is on it. */
export const GET = defineRoute({
  auth: { kind: "client" },
  handler: async ({ actor }) => ({ members: await listMembers(actor.tenantId, actor.clientId) }),
});

/** COM-003: invite someone by e-mail; they set their own password from a one-time link. */
export const POST = defineRoute({
  auth: { kind: "client", can: "users" },
  rateLimit: RATE_PRESETS.OTP_REQUEST,
  body: z.object({
    email: z.email().max(254),
    fullName: z.string().trim().min(2).max(120),
    role: z.enum(MEMBER_ROLES),
  }),
  status: 201,
  handler: async ({ actor, body, meta }) => {
    const member = await inviteMember(actor, body);
    await audit({ actorType: "CLIENT", actorId: actor.loginId, tenantId: actor.tenantId, action: "client.member.invited", targetType: "ClientMember", targetId: member.id, after: { clientId: actor.clientId, email: member.email, role: member.role }, ip: meta.ip, userAgent: meta.userAgent });
    return { member };
  },
});
