import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { readSessionToken } from "@/lib/auth/session";
import { endOtherSessions, listSessions } from "@/lib/auth/session-list";

/** FLT-012 follow-up: where this transporter portal login is signed in. */
export const GET = defineRoute({
  auth: { kind: "transporter" },
  handler: async ({ actor }) => ({
    sessions: await listSessions({ userType: "TRANSPORTER", userId: actor.userId, tenantId: actor.tenantId }, await readSessionToken("TRANSPORTER")),
  }),
});

/** FLT-012 follow-up: sign this portal login out everywhere else. */
export const DELETE = defineRoute({
  auth: { kind: "transporter" },
  idempotent: false,
  handler: async ({ actor, meta }) => {
    const result = await endOtherSessions({ userType: "TRANSPORTER", userId: actor.userId, tenantId: actor.tenantId }, await readSessionToken("TRANSPORTER"));
    await audit({ module: "FLEET", actorType: "TRANSPORTER", actorId: actor.userId, tenantId: actor.tenantId, action: "auth.signed_out_elsewhere", targetType: "TransporterMember", targetId: actor.userId, after: result, ip: meta.ip, userAgent: meta.userAgent });
    return result;
  },
});
