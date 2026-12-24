import { PERMISSIONS } from "@/lib/auth/guards";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { ReportIncident, listTripIncidents, reportIncident } from "@/lib/fleet/incidents";

/** FLT-006: a trip's incidents, newest first. */
export const GET = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_FLEET_TRANSPORTS_READ.key, module: "FLEET" },
  handler: async ({ actor, params }) => ({ incidents: await listTripIncidents(actor.tenantId, params.id) }),
});

/** FLT-006: report an incident on a trip in transit. */
export const POST = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_FLEET_TRANSPORTS_WRITE.key, module: "FLEET" },
  body: ReportIncident,
  handler: async ({ actor, params, body, meta }) => {
    const id = params.id;
    const incident = await reportIncident(actor, id, body);
    await audit({
      module: "FLEET",
      actorType: "TENANT_USER",
      actorId: actor.userId,
      action: "trip_incident.report",
      tenantId: actor.tenantId,
      targetType: "TripIncident",
      targetId: incident.id,
      after: { transportId: id, type: body.type, litresLost: body.litresLost, cost: body.cost } as object,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    return { incident };
  },
});
