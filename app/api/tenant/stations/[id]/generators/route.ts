import { PERMISSIONS } from "@/lib/auth/guards";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { addGenerator, generatorBoard, GeneratorInput } from "@/lib/station/generators";

/** STN-013: the station's generators, what is running now, this month so far and the recent power log. */
export const GET = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_STATIONS_READ.key, module: "STATION" },
  handler: async ({ actor, params }) => generatorBoard(actor, params.id),
});

/** STN-013: add a generator to the station (optionally with its hour meter today). */
export const POST = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_STATIONS_WRITE.key, module: "STATION" },
  body: GeneratorInput,
  status: 201,
  handler: async ({ actor, body, params, meta }) => {
    const g = await addGenerator(actor, params.id, body);
    await audit({ actorType: "TENANT_USER", actorId: actor.userId, tenantId: actor.tenantId, action: "generator.created", targetType: "Generator", targetId: g.id, after: { stationId: params.id, name: g.name, fuel: g.fuel }, ip: meta.ip, userAgent: meta.userAgent });
    return { generator: { id: g.id, name: g.name } };
  },
});
