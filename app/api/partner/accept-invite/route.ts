import { z } from "zod";
import { RATE_PRESETS } from "@/lib/auth/rate-limit";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { bindPortalTenant } from "@/lib/fleet/transporter-portal/login";
import { acceptTransporterInvite, peekTransporterInvite } from "@/lib/fleet/transporter-portal/members";

const Token = z.string().trim().min(20).max(200);

/** FLT-012: who a set-password link is for (null when it expired or was used). */
export const GET = defineRoute({
  auth: { kind: "public" },
  rateLimit: RATE_PRESETS.RESET_PASSWORD,
  query: z.object({ token: Token }),
  handler: async ({ query }) => {
    const tenant = await bindPortalTenant();
    return { invite: await peekTransporterInvite(tenant.id, query.token) };
  },
});

/** FLT-012: set the password from an invite or reset link; the person then signs in. */
export const POST = defineRoute({
  auth: { kind: "public" },
  rateLimit: RATE_PRESETS.RESET_PASSWORD,
  idempotent: false,
  body: z.object({ token: Token, password: z.string().min(1).max(200) }),
  handler: async ({ body, meta }) => {
    const tenant = await bindPortalTenant();
    const { memberId, email } = await acceptTransporterInvite(tenant.id, body.token, body.password);
    await audit({ module: "FLEET", actorType: "TRANSPORTER", actorId: memberId, tenantId: tenant.id, action: "transporter.member.password_set", targetType: "TransporterMember", targetId: memberId, ip: meta.ip, userAgent: meta.userAgent });
    return { email, redirect: "/partner/login" };
  },
});
