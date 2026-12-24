import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/guards";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { stationAssetsRepo, tenantScope } from "@/lib/db/repositories";

const CreatePumpSchema = z.object({
  name: z.string().min(1).max(50),
  tankId: z.string().min(1),
  nozzles: z.array(z.object({ name: z.string().min(1).max(50) })).min(1),
});

/** The station's pumps with their tank and nozzles. */
export const GET = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_STATIONS_READ.key, module: "STATION" },
  handler: async ({ params }) => {
    const repo = stationAssetsRepo(tenantScope());
    await repo.requireStation(params.id);
    return repo.pumps(params.id);
  },
});

/** Add a pump and its nozzles on one of the station's tanks. */
export const POST = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_STATIONS_WRITE.key, module: "STATION" },
  body: CreatePumpSchema,
  handler: async ({ actor, body, params, meta }) => {
    const repo = stationAssetsRepo(tenantScope());
    await repo.requireStation(params.id);
    const pump = await repo.createPump(params.id, body);
    await audit({
      actorType: "TENANT_USER",
      actorId: actor.userId,
      action: "pump.create",
      tenantId: actor.tenantId,
      targetType: "Pump",
      targetId: pump.id,
      after: { name: pump.name, tankId: pump.tankId, nozzleCount: pump.nozzles.length } as object,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    return { pump };
  },
});
