import { RATE_PRESETS } from "@/lib/auth/rate-limit";
import { audit } from "@/lib/auth/audit";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { defineRoute } from "@/lib/api/define-route";
import { resendTransporterMemberLink } from "@/lib/fleet/transporter-portal/members";

/** FLT-012: send a fresh set-password link (re-invite, or a forgotten password). */
export const POST = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_FLEET_TRUCKS_WRITE.key, module: "FLEET" },
  rateLimit: RATE_PRESETS.OTP_REQUEST,
  handler: async ({ actor, params, meta }) => {
    const member = await resendTransporterMemberLink({ tenantId: actor.tenantId, transporterId: params.id, byId: actor.userId, selfMemberId: null }, params.memberId);
    await audit({ module: "FLEET", actorType: "TENANT_USER", actorId: actor.userId, tenantId: actor.tenantId, action: "transporter.member.link_sent", targetType: "TransporterMember", targetId: params.memberId, ip: meta.ip, userAgent: meta.userAgent });
    return { member };
  },
});
