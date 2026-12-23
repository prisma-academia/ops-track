import { audit } from "@/lib/auth/audit";
import { RATE_PRESETS } from "@/lib/auth/rate-limit";
import { defineRoute } from "@/lib/api/define-route";
import { resendMemberLink } from "@/lib/client-portal/members";

/** COM-003: e-mail a fresh set-password link (re-sends an invite, or resets a member's password). */
export const POST = defineRoute({
  auth: { kind: "client", can: "users" },
  rateLimit: RATE_PRESETS.OTP_REQUEST,
  handler: async ({ actor, params, meta }) => {
    const member = await resendMemberLink(actor, params.id);
    await audit({ actorType: "CLIENT", actorId: actor.loginId, tenantId: actor.tenantId, action: "client.member.link_sent", targetType: "ClientMember", targetId: params.id, after: { status: member.status }, ip: meta.ip, userAgent: meta.userAgent });
    return { member };
  },
});
