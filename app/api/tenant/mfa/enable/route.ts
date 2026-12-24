import { z } from "zod";
import { defineRoute } from "@/lib/api/define-route";
import { DomainError } from "@/lib/api/domain-error";
import { getSession, readSessionToken } from "@/lib/auth/session";
import { confirmMfaSetup } from "@/lib/auth/mfa";
import { audit } from "@/lib/auth/audit";

/** ID-005: confirm enrolment with a first code; returns the recovery codes once. */
export const POST = defineRoute({
  auth: { kind: "tenant", allowMfaEnrolment: true }, // Q5: reachable before enrolment
  idempotent: false,
  body: z.object({ code: z.string().min(6).max(20) }),
  handler: async ({ actor, body, meta }) => {
    const session = await getSession(await readSessionToken("TENANT"));
    if (!session) throw new DomainError(401, "unauthenticated", "Sign in again.");
    const result = await confirmMfaSetup({ type: "TENANT", id: actor.userId }, body.code, session.id);
    await audit({ actorType: "TENANT_USER", actorId: actor.userId, tenantId: actor.tenantId, action: "auth.mfa_enabled", targetType: "TenantUser", targetId: actor.userId, ip: meta.ip, userAgent: meta.userAgent });
    return result;
  },
});
