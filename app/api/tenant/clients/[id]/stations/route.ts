import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/guards";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { clientsRepo, inTenantTransaction, tenantScope } from "@/lib/db/repositories";

const UpdateStationsSchema = z.object({
  stationIds: z.array(z.string()),
});

/** Replace the stations a client may fuel at. */
export const PUT = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_CLIENTS_WRITE.key },
  body: UpdateStationsSchema,
  handler: async ({ actor, body, params, meta }) => {
    const repo = clientsRepo(tenantScope());
    await repo.requireClient(params.id);
    // Every station must belong to this workspace.
    await repo.assertStationsInTenant(body.stationIds);
    await inTenantTransaction((scope) => clientsRepo(scope).replaceStations(params.id, body.stationIds));
    await audit({
      actorType: "TENANT_USER",
      actorId: actor.userId,
      action: "client.stations.update",
      tenantId: actor.tenantId,
      targetType: "Client",
      targetId: params.id,
      after: { stationIds: body.stationIds } as object,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    return { success: true, count: body.stationIds.length };
  },
});
