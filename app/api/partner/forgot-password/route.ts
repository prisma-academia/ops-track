import { z } from "zod";
import { audit } from "@/lib/auth/audit";
import { enforceRateLimit, RATE_PRESETS } from "@/lib/auth/rate-limit";
import { defineRoute } from "@/lib/api/define-route";
import { bindPortalTenant } from "@/lib/fleet/transporter-portal/login";
import { requestTransporterPasswordReset } from "@/lib/fleet/transporter-portal/members";

/**
 * FLT-012 follow-up: self-serve "forgot password" for transporter portal
 * logins. Always answers `sent`, whether or not the e-mail has a login, so it
 * cannot be used to find out who does. Rate-limited per address and per IP.
 */
export const POST = defineRoute({
  auth: { kind: "public" },
  rateLimit: RATE_PRESETS.FORGOT_PASSWORD,
  idempotent: false,
  body: z.object({ email: z.preprocess((v) => (typeof v === "string" ? v.trim().toLowerCase() : v), z.email().max(254)) }),
  handler: async ({ body, meta }) => {
    await enforceRateLimit(RATE_PRESETS.FORGOT_PASSWORD, ["partner", body.email]);
    const tenant = await bindPortalTenant();
    const hit = await requestTransporterPasswordReset(tenant.id, body.email);
    if (hit) {
      await audit({ module: "FLEET", actorType: "SYSTEM", actorId: null, action: "auth.transporter_forgot_password", tenantId: tenant.id, targetType: "TransporterMember", targetId: hit.memberId, ip: meta.ip, userAgent: meta.userAgent });
    }
    return { sent: true };
  },
});
