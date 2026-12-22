import { prisma } from "@/lib/db/client";
import { requireTenantActor, PERMISSIONS } from "@/lib/auth/guards";
import { audit, requestMeta } from "@/lib/auth/audit";
import { ok } from "@/lib/api/respond";
import { handleError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { ReportIncident, reportIncident } from "@/lib/fleet/incidents";

/** FLT-006: a trip's incidents, newest first. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const actor = await requireTenantActor(PERMISSIONS.TENANT_FLEET_TRANSPORTS_READ.key, "FLEET");
    const incidents = await prisma.tripIncident.findMany({ where: { tenantId: actor.tenantId, transportId: id }, orderBy: { occurredAt: "desc" } });
    return ok({ incidents });
  } catch (e) {
    return handleError(e);
  }
}

/** FLT-006: report an incident on a trip in transit. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireCsrf(request);
    const { id } = await params;
    const actor = await requireTenantActor(PERMISSIONS.TENANT_FLEET_TRANSPORTS_WRITE.key, "FLEET");
    const body = ReportIncident.parse(await request.json());
    const incident = await reportIncident(actor, id, body);
    const meta = requestMeta(request);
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
    return ok({ incident });
  } catch (e) {
    return handleError(e);
  }
}
