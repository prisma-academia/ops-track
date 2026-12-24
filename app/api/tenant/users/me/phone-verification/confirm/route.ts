import { z } from "zod";
import { defineRoute } from "@/lib/api/define-route";
import { audit } from "@/lib/auth/audit";
import { confirmPhoneVerification } from "@/lib/comms/phone-otp";

/** SS-002: check the code (Termii verify token); a right code marks the profile's mobile number confirmed. Audited. */
export const POST = defineRoute({
  auth: { kind: "tenant" },
  rateLimit: { name: "phone-verification-confirm", limit: 10, windowSeconds: 15 * 60 },
  body: z.object({ verificationId: z.string().min(1).max(40), code: z.string().trim().regex(/^\d{4,8}$/, "Enter the code from the text message.") }),
  handler: async ({ actor, body, meta }) => {
    const result = await confirmPhoneVerification(actor.userId, body.verificationId, body.code);
    await audit({
      actorType: "TENANT_USER",
      actorId: actor.userId,
      tenantId: actor.tenantId,
      action: "user.phone.verified",
      targetType: "TenantUser",
      targetId: actor.userId,
      after: { phone: result.phone, verificationId: body.verificationId },
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    return result;
  },
});
