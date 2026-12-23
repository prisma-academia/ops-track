import { z } from "zod";
import { audit } from "@/lib/auth/audit";
import { hasPermission, PERMISSIONS } from "@/lib/auth/permissions";
import { defineRoute } from "@/lib/api/define-route";
import { DomainError } from "@/lib/api/domain-error";
import { DISPENSE_AUTH } from "@/lib/commercial/dispense";
import { cancelFill, dispenseApprovedFill } from "@/lib/commercial/fill-approval";
import { voidFill } from "@/lib/commercial/fill-void";

/**
 * COM-002: pump a fill the client approved, cancel one that hasn't been
 * pumped, or (supervisors with clients:write only) void a dispensed fill with
 * a reason, which reverses the money and tells the client.
 */
export const POST = defineRoute({
  auth: DISPENSE_AUTH,
  body: z.object({ action: z.enum(["dispense", "cancel", "void"]), reason: z.string().trim().max(500).optional() }),
  handler: async ({ actor, body, params, meta }) => {
    let result: { id: string; status: string };
    if (body.action === "dispense") {
      result = await dispenseApprovedFill({ tenantId: actor.tenantId, orderId: params.id, actorId: actor.userId });
    } else if (body.action === "void") {
      if (!hasPermission(actor, PERMISSIONS.TENANT_CLIENTS_WRITE.key)) {
        throw new DomainError(403, "forbidden", "Only a supervisor who manages client accounts can void a fill.");
      }
      result = await voidFill({ tenantId: actor.tenantId, orderId: params.id, actorId: actor.userId, reason: body.reason });
    } else {
      result = await cancelFill({ tenantId: actor.tenantId, orderId: params.id, actorId: actor.userId, reason: body.reason });
    }
    await audit({ actorType: "TENANT_USER", actorId: actor.userId, tenantId: actor.tenantId, action: `client.fuel_order.${body.action}`, targetType: "ClientFuelOrder", targetId: params.id, after: { status: result.status, reason: body.reason ?? null }, ip: meta.ip, userAgent: meta.userAgent });
    return result;
  },
});
