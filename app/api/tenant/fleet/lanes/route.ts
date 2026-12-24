import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/guards";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { DomainError } from "@/lib/api/domain-error";
import { fleetNetworkRepo, inTenantTransaction, tenantScope } from "@/lib/db/repositories";

/** DM-007: lanes with their current rate cards. */
export const GET = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_FLEET_READ.key, module: "FLEET" },
  handler: async () => ({ lanes: await fleetNetworkRepo(tenantScope()).listLanes() }),
});

/** DM-007: add a lane between two locations. */
export const POST = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_FLEET_SETTINGS_WRITE.key, module: "FLEET" },
  body: z.object({ originId: z.string(), destinationId: z.string(), distanceKm: z.coerce.number().positive().max(5000).optional(), standardTransitHours: z.coerce.number().positive().max(500).optional() }).refine((b) => b.originId !== b.destinationId, { message: "A lane needs two different places.", path: ["destinationId"] }),
  status: 201,
  handler: async ({ actor, body, meta }) => {
    // ARCH-003: the lane and the trips it picks up commit together.
    const { lane, tripsLinked } = await inTenantTransaction(async (scope) => {
      const repo = fleetNetworkRepo(scope);
      await repo.requireLocations([body.originId, body.destinationId]);
      if (await repo.laneBetween(body.originId, body.destinationId)) throw new DomainError(409, "lane_exists", "This lane is already set up.");
      const lane = await repo.createLane(body);
      return { lane, tripsLinked: await repo.linkTripsToLane(lane) };
    });
    await audit({ actorType: "TENANT_USER", actorId: actor.userId, tenantId: actor.tenantId, action: "lane.create", targetType: "Lane", targetId: lane.id, after: { originId: body.originId, destinationId: body.destinationId, tripsLinked }, ip: meta.ip, userAgent: meta.userAgent });
    return { lane, tripsLinked };
  },
});
