import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/guards";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { voidCashLine } from "@/lib/fleet/trip-cash";

/** FLT-010: void an advance or expense line (kept, with the reason). */
export const PATCH = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_FLEET_TRANSPORTS_WRITE.key, module: "FLEET" },
  body: z.object({ action: z.literal("void"), reason: z.string().trim().min(3).max(500) }),
  handler: async ({ actor, body, params, meta }) => {
    const { id, lineId } = params as { id: string; lineId: string };
    const line = await voidCashLine(actor, id, lineId, body.reason);
    await audit({
      module: "FLEET", actorType: "TENANT_USER", actorId: actor.userId, tenantId: actor.tenantId, action: "trip_cash.void",
      targetType: "TripCashLine", targetId: line.id, after: { transportId: id, reason: body.reason }, ip: meta.ip, userAgent: meta.userAgent,
    });
    return { line };
  },
});
