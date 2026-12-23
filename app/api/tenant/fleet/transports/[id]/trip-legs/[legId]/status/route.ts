import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/guards";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { setTripLegStatus } from "@/lib/fleet/trip-progress";

const UpdateStatusSchema = z.object({
  status: z.enum(["PENDING", "ASSIGNED", "IN_PROGRESS", "COMPLETED", "CANCELLED"]),
});

export const PATCH = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_FLEET_TRANSPORTS_WRITE.key, module: "FLEET" },
  body: UpdateStatusSchema,
  handler: async ({ actor, params, body, meta }) => {
    const { leg, updatedLeg } = await setTripLegStatus(actor.tenantId, params.legId, body.status);
    await audit({
      module: "FLEET",
      actorType: "TENANT_USER",
      actorId: actor.userId,
      action: "transport.tripleg.update",
      tenantId: actor.tenantId,
      targetType: "TransportTripLeg",
      targetId: leg.id,
      before: { status: leg.status } as object,
      after: { status: updatedLeg.status } as object,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    return { leg: updatedLeg };
  },
});
