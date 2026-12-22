import { requireTenantActor, PERMISSIONS } from "@/lib/auth/guards";
import { audit, requestMeta } from "@/lib/auth/audit";
import { ok } from "@/lib/api/respond";
import { handleError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { ActOnIncident, actOnIncident } from "@/lib/fleet/incidents";

/** FLT-006: resolve, declare a total loss, reopen, or update the insurance claim. */
export async function PATCH(request: Request, { params }: { params: Promise<{ incidentId: string }> }) {
  try {
    await requireCsrf(request);
    const { incidentId } = await params;
    const actor = await requireTenantActor(PERMISSIONS.TENANT_FLEET_TRANSPORTS_WRITE.key, "FLEET");
    const body = ActOnIncident.parse(await request.json());
    const incident = await actOnIncident(actor, incidentId, body);
    const meta = requestMeta(request);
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
    return ok({ incident });
  } catch (e) {
    return handleError(e);
  }
}
