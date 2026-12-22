import { z } from "zod";
import { prisma } from "@/lib/db/client";
import { requireTenantActor, PERMISSIONS } from "@/lib/auth/guards";
import { audit, requestMeta } from "@/lib/auth/audit";
import { ok } from "@/lib/api/respond";
import { handleError, DomainError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { MILESTONES, milestoneUpdate } from "@/lib/fleet/trip";

const Body = z.object({
  milestone: z.enum(MILESTONES),
  /** When it happened; defaults to now. */
  at: z.string().datetime({ offset: true }).optional(),
});

/** FLT-002: record that a trip loaded, departed or arrived. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireCsrf(request);
    const { id } = await params;
    const actor = await requireTenantActor(PERMISSIONS.TENANT_FLEET_TRANSPORTS_WRITE.key, "FLEET");
    const body = Body.parse(await request.json());
    const trip = await prisma.transport.findFirst({
      where: { id, tenantId: actor.tenantId },
      select: { id: true, status: true, loadedAt: true, departedAt: true, arrivedAt: true },
    });
    if (!trip) throw new DomainError(404, "not_found", "Transport not found.");

    const now = new Date();
    const data = milestoneUpdate(trip, body.milestone, body.at ? new Date(body.at) : now, now);
    const updated = await prisma.transport.update({
      where: { id: trip.id },
      data,
      select: { id: true, loadedAt: true, departedAt: true, arrivedAt: true },
    });

    const meta = requestMeta(request);
    await audit({
      module: "FLEET",
      actorType: "TENANT_USER",
      actorId: actor.userId,
      action: `transport.${body.milestone.toLowerCase()}`,
      tenantId: actor.tenantId,
      targetType: "Transport",
      targetId: trip.id,
      after: data as object,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    return ok({ transport: updated });
  } catch (e) {
    return handleError(e);
  }
}
