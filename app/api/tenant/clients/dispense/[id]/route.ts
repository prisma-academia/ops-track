import { z } from "zod";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { DISPENSE_AUTH } from "@/lib/commercial/dispense";
import { cancelFill, dispenseApprovedFill } from "@/lib/commercial/fill-approval";


/** COM-002: pump a fill the client approved, or cancel one that hasn't been pumped. */
export const POST = defineRoute({
  auth: DISPENSE_AUTH,
  body: z.object({ action: z.enum(["dispense", "cancel"]), reason: z.string().trim().max(500).optional() }),
  handler: async ({ actor, body, params, meta }) => {
    const result = body.action === "dispense"
      ? await dispenseApprovedFill({ tenantId: actor.tenantId, orderId: params.id, actorId: actor.userId })
      : await cancelFill({ tenantId: actor.tenantId, orderId: params.id, actorId: actor.userId, reason: body.reason });
    await audit({ actorType: "TENANT_USER", actorId: actor.userId, tenantId: actor.tenantId, action: `client.fuel_order.${body.action}`, targetType: "ClientFuelOrder", targetId: params.id, after: { status: result.status, reason: body.reason ?? null }, ip: meta.ip, userAgent: meta.userAgent });
    return result;
  },
});
