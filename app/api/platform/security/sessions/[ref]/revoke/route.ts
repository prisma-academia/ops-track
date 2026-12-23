import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/guards";
import { defineRoute } from "@/lib/api/define-route";
import { audit } from "@/lib/auth/audit";
import { currentPlatformSessionId, revokeStaffSession } from "@/lib/platform/sign-in-security";

/** CON-012: sign a console staff session out now (lost laptop, staff leaving). Reason audited. */
export const POST = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_TENANTS_WRITE.key },
  body: z.object({ reason: z.string().trim().min(5, "Say why (at least 5 characters).").max(300) }),
  handler: async ({ actor, body, params, meta }) => {
    const { ref } = params as { ref: string };
    const r = await revokeStaffSession(ref, await currentPlatformSessionId());
    await audit({ actorType: "PLATFORM_USER", actorId: actor.userId, tenantId: null, action: "security.session_revoke", targetType: "PlatformUser", targetId: r.userId, after: { sessionRef: r.ref, sessionIp: r.ip, issuedAt: r.issuedAt, reason: body.reason }, ip: meta.ip, userAgent: meta.userAgent });
    return { revoked: true };
  },
});
