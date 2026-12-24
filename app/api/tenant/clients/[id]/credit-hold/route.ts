import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/guards";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { setCreditHold } from "@/lib/commercial/collections";

/** FIN-003: put a client's credit on hold by hand, or release it. */
export const POST = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_CLIENTS_WRITE.key, module: "STATION" },
  body: z.object({ hold: z.boolean(), reason: z.string().trim().max(500).optional() }),
  handler: async ({ actor, body, params, meta }) => {
    const client = await setCreditHold({ tenantId: actor.tenantId, clientId: params.id, hold: body.hold, reason: body.reason });
    await audit({
      actorType: "TENANT_USER", actorId: actor.userId, tenantId: actor.tenantId,
      action: body.hold ? "client.credit_hold" : "client.credit_release", targetType: "Client", targetId: params.id,
      after: { creditHoldReason: client.creditHoldReason }, ip: meta.ip, userAgent: meta.userAgent,
    });
    return { client };
  },
});
