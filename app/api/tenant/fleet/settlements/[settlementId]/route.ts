import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/guards";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { actOnSettlement } from "@/lib/fleet/settlement";

/** FLT-005: approve (someone other than the preparer) or record a dispute. */
export const PATCH = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_FLEET_PAYMENTS_WRITE.key, module: "FLEET" },
  body: z.discriminatedUnion("action", [
    z.object({ action: z.literal("approve") }),
    z.object({ action: z.literal("dispute"), reason: z.string().trim().min(3).max(2000) }),
  ]),
  handler: async ({ actor, body, params, meta }) => {
    const settlement = await actOnSettlement(actor, params.settlementId, body);
    await audit({
      module: "FLEET", actorType: "TENANT_USER", actorId: actor.userId, action: `trip_settlement.${body.action}`,
      tenantId: actor.tenantId, targetType: "TripSettlement", targetId: settlement.id, after: body as object, ip: meta.ip, userAgent: meta.userAgent,
    });
    return { settlement };
  },
});
