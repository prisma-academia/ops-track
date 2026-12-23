import { z } from "zod";
import { defineRoute } from "@/lib/api/define-route";
import { DomainError } from "@/lib/api/domain-error";
import { checkMfa, disableMfa } from "@/lib/auth/mfa";
import { audit } from "@/lib/auth/audit";

/** ID-005: turn off your own authenticator; needs a current code or a recovery code. */
export const POST = defineRoute({
  auth: { kind: "tenant" },
  idempotent: false,
  body: z.object({ code: z.string().max(20).optional(), recoveryCode: z.string().max(40).optional() }),
  handler: async ({ actor, body, meta }) => {
    const who = { type: "TENANT" as const, id: actor.userId };
    if (!(await checkMfa(who, body))) throw new DomainError(401, "mfa_invalid", "That code did not match.");
    await disableMfa(who);
    await audit({ actorType: "TENANT_USER", actorId: actor.userId, tenantId: actor.tenantId, action: "auth.mfa_disabled", targetType: "TenantUser", targetId: actor.userId, ip: meta.ip, userAgent: meta.userAgent });
    return { disabled: true };
  },
});
