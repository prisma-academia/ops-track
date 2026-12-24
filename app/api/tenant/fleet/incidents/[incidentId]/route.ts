import { PERMISSIONS } from "@/lib/auth/guards";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { ActOnIncident, actOnIncident } from "@/lib/fleet/incidents";

/** FLT-006: resolve, declare a total loss, reopen, or update the insurance claim. */
export const PATCH = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_FLEET_TRANSPORTS_WRITE.key, module: "FLEET" },
  body: ActOnIncident,
  handler: async ({ actor, params, body, meta }) => {
    const incident = await actOnIncident(actor, params.incidentId, body);
    await audit({
      module: "FLEET",
      actorType: "TENANT_USER",
      actorId: actor.userId,
      action: `trip_incident.${body.action}`,
      tenantId: actor.tenantId,
      targetType: "TripIncident",
      targetId: incident.id,
      after: body as object,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    return { incident };
  },
});
