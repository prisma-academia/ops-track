import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { readSessionToken } from "@/lib/auth/session";
import { endOtherSessions, listSessions } from "@/lib/auth/session-list";

/** ID-003 (US-2.8): where you are signed in (browsers and app installs), newest activity first. */
export const GET = defineRoute({
  auth: { kind: "tenant" },
  handler: async ({ actor }) => ({
    sessions: await listSessions({ userType: "TENANT", userId: actor.userId, tenantId: actor.tenantId }, await readSessionToken("TENANT")),
  }),
});

/** ID-003 (US-2.8): sign out everywhere else. This browser (or app) stays signed in; every other session and app install ends. */
export const DELETE = defineRoute({
  auth: { kind: "tenant" },
  idempotent: false,
  handler: async ({ actor, meta }) => {
    const result = await endOtherSessions({ userType: "TENANT", userId: actor.userId, tenantId: actor.tenantId }, await readSessionToken("TENANT"));
    await audit({ actorType: "TENANT_USER", actorId: actor.userId, tenantId: actor.tenantId, action: "auth.signed_out_elsewhere", targetType: "TenantUser", targetId: actor.userId, after: result, ip: meta.ip, userAgent: meta.userAgent });
    return result;
  },
});
