import { defineRoute } from "@/lib/api/define-route";
import { audit } from "@/lib/auth/audit";
import { DriverIncidentBody, recordDriverIncident, withDriverLink } from "@/lib/fleet/driver-trip";

/** FLT-011 follow-up: the driver reports a problem on the trip (breakdown, accident, robbery…); staff check it and record any loss. */
export const POST = defineRoute({
  auth: { kind: "public" },
  body: DriverIncidentBody,
  idempotent: false,
  rateLimit: { name: "driver-trip-incident", limit: 20, windowSeconds: 15 * 60 },
  handler: async ({ body, params, meta }) =>
    withDriverLink((params as { token: string }).token, async (link) => {
      const out = await recordDriverIncident(link, body);
      if (!out.replay) {
        await audit({
          module: "FLEET", actorType: "SYSTEM", actorId: `driver-link:${link.linkId}`, tenantId: link.tenantId, action: "driver_incident.report",
          targetType: "TripIncident", targetId: out.incident.id, after: { transportId: link.transportId, type: body.type, located: body.latitude != null }, ip: meta.ip, userAgent: meta.userAgent,
        });
      }
      return { incident: { id: out.incident.id }, replay: out.replay };
    }),
});
