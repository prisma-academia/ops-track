import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/guards";
import { defineRoute } from "@/lib/api/define-route";
import { tankOf, volumesFromDip } from "@/lib/station/strapping-service";

/** STN-002: preview what a dip in cm works out to, before recording it. */
export const GET = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_DIPPINGS_WRITE.key, module: "STATION" },
  query: z.object({ dipCm: z.coerce.number().nonnegative().max(2000), waterCm: z.coerce.number().nonnegative().max(2000).optional(), temperatureC: z.coerce.number().min(-10).max(60).optional() }),
  handler: async ({ actor, query, params }) => {
    const tank = await tankOf(actor.tenantId, params.id, params.tankId);
    return volumesFromDip({ tenantId: actor.tenantId, tankId: tank.id, product: tank.productType, ...query });
  },
});
