import { RATE_PRESETS } from "@/lib/auth/rate-limit";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { resendTransporterMemberLink } from "@/lib/fleet/transporter-portal/members";

/** FLT-012: send a colleague a fresh set-password link (re-invite, or a new password). */
export const POST = defineRoute({
  auth: { kind: "transporter", can: "users" },
  rateLimit: RATE_PRESETS.OTP_REQUEST,
  handler: async ({ actor, params, meta }) => {
    const id = params.id;
    const member = await resendTransporterMemberLink({ tenantId: actor.tenantId, transporterId: actor.transporterId, byId: actor.userId, selfMemberId: actor.userId }, id);
    await audit({ module: "FLEET", actorType: "TRANSPORTER", actorId: actor.userId, tenantId: actor.tenantId, action: "transporter.member.link_sent", targetType: "TransporterMember", targetId: id, ip: meta.ip, userAgent: meta.userAgent });
    return { member };
  },
});
