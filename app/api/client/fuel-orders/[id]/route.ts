import { z } from "zod";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { decideFill } from "@/lib/commercial/fill-approval";

/** COM-002: the client admin approves or declines a fill waiting at the pump. */
export const POST = defineRoute({
  auth: { kind: "client", can: "approve" },
  body: z.object({ approve: z.boolean(), note: z.string().trim().max(500).optional() }),
  handler: async ({ actor, body, params, meta }) => {
    const result = await decideFill({ tenantId: actor.tenantId, clientId: actor.clientId, orderId: params.id, approve: body.approve, note: body.note, actorId: actor.loginId });
    await audit({ actorType: "CLIENT", actorId: actor.loginId, tenantId: actor.tenantId, action: body.approve ? "client.fuel_order.approved" : "client.fuel_order.declined", targetType: "ClientFuelOrder", targetId: params.id, ip: meta.ip, userAgent: meta.userAgent });
    return result;
  },
});
