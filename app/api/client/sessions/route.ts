import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { readSessionToken } from "@/lib/auth/session";
import { endOtherSessions, listSessions } from "@/lib/auth/session-list";

/** ID-003 (US-2.8): where this client account is signed in. */
export const GET = defineRoute({
  auth: { kind: "client" },
  handler: async ({ actor }) => ({
    sessions: await listSessions({ userType: "CLIENT", userId: actor.clientId, tenantId: actor.tenantId }, await readSessionToken("CLIENT")),
  }),
});

/** ID-003 (US-2.8): sign out everywhere else. */
export const DELETE = defineRoute({
  auth: { kind: "client" },
  idempotent: false,
  handler: async ({ actor, meta }) => {
    const result = await endOtherSessions({ userType: "CLIENT", userId: actor.clientId, tenantId: actor.tenantId }, await readSessionToken("CLIENT"));
    await audit({ actorType: "CLIENT", actorId: actor.clientId, tenantId: actor.tenantId, action: "auth.signed_out_elsewhere", targetType: "Client", targetId: actor.clientId, after: result, ip: meta.ip, userAgent: meta.userAgent });
    return result;
  },
});
