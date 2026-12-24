import { defineRoute } from "@/lib/api/define-route";
import { audit } from "@/lib/auth/audit";
import { startPhoneVerification } from "@/lib/comms/phone-otp";

/**
 * SS-002: text a one-time code (Termii send token) to the mobile number on
 * the signed-in staff member's profile. Rate-limited per person; audited
 * with the number masked.
 */
export const POST = defineRoute({
  auth: { kind: "tenant" },
  rateLimit: { name: "phone-verification-start", limit: 5, windowSeconds: 15 * 60 },
  handler: async ({ actor, meta }) => {
    const result = await startPhoneVerification(actor.userId);
    await audit({
      actorType: "TENANT_USER",
      actorId: actor.userId,
      tenantId: actor.tenantId,
      action: "user.phone.code_sent",
      targetType: "TenantUser",
      targetId: actor.userId,
      after: { sentTo: result.sentTo, dryRun: result.dryRun, verificationId: result.verificationId },
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    return result;
  },
});
