import { PERMISSIONS } from "@/lib/auth/guards";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { GeneratorUpdate, updateGenerator } from "@/lib/station/generators";

/** STN-013: rename a generator, change its expected burn, or retire / reactivate it. */
export const PATCH = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_STATIONS_WRITE.key, module: "STATION" },
  body: GeneratorUpdate,
  handler: async ({ actor, body, params, meta }) => {
    const g = await updateGenerator(actor, params.id, params.generatorId, body);
    await audit({ actorType: "TENANT_USER", actorId: actor.userId, tenantId: actor.tenantId, action: "generator.updated", targetType: "Generator", targetId: g.id, after: { ...body }, ip: meta.ip, userAgent: meta.userAgent });
    return { generator: { id: g.id, name: g.name, status: g.status } };
  },
});
