import { z } from "zod";
import { prisma } from "@/lib/db/client";
import { PERMISSIONS } from "@/lib/auth/guards";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { DomainError } from "@/lib/api/domain-error";

/** DM-007: lanes with their current rate cards. */
export const GET = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_FLEET_READ.key, module: "FLEET" },
  handler: async ({ actor }) => {
    const lanes = await prisma.lane.findMany({
      where: { tenantId: actor.tenantId },
      orderBy: { createdAt: "asc" },
      include: { origin: { select: { id: true, name: true } }, destination: { select: { id: true, name: true } }, rateCards: { where: { OR: [{ effectiveTo: null }, { effectiveTo: { gte: new Date() } }] }, orderBy: { effectiveFrom: "desc" } }, _count: { select: { trips: true } } },
    });
    return { lanes };
  },
});

/** DM-007: add a lane between two locations. */
export const POST = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_FLEET_SETTINGS_WRITE.key, module: "FLEET" },
  body: z.object({ originId: z.string(), destinationId: z.string(), distanceKm: z.coerce.number().positive().max(5000).optional(), standardTransitHours: z.coerce.number().positive().max(500).optional() }).refine((b) => b.originId !== b.destinationId, { message: "A lane needs two different places.", path: ["destinationId"] }),
  status: 201,
  handler: async ({ actor, body, meta }) => {
    const found = await prisma.location.count({ where: { tenantId: actor.tenantId, id: { in: [body.originId, body.destinationId] } } });
    if (found !== 2) throw new DomainError(404, "not_found", "Location not found.");
    const exists = await prisma.lane.findUnique({ where: { tenantId_originId_destinationId: { tenantId: actor.tenantId, originId: body.originId, destinationId: body.destinationId } }, select: { id: true } });
    if (exists) throw new DomainError(409, "lane_exists", "This lane is already set up.");
    const lane = await prisma.lane.create({ data: { tenantId: actor.tenantId, originId: body.originId, destinationId: body.destinationId, distanceKm: body.distanceKm ?? null, standardTransitHours: body.standardTransitHours ?? null } });
    // Trips already run on this pair of places join the lane.
    const linked = await prisma.transport.updateMany({ where: { tenantId: actor.tenantId, originLocationId: body.originId, destinationLocationId: body.destinationId, laneId: null }, data: { laneId: lane.id } });
    await audit({ actorType: "TENANT_USER", actorId: actor.userId, tenantId: actor.tenantId, action: "lane.create", targetType: "Lane", targetId: lane.id, after: { originId: body.originId, destinationId: body.destinationId, tripsLinked: linked.count }, ip: meta.ip, userAgent: meta.userAgent });
    return { lane, tripsLinked: linked.count };
  },
});
