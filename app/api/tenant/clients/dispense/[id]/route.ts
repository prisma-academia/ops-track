import { z } from "zod";
import { audit } from "@/lib/auth/audit";
import { hasPermission, PERMISSIONS } from "@/lib/auth/permissions";
import { defineRoute } from "@/lib/api/define-route";
import { ok } from "@/lib/api/respond";
import { DomainError } from "@/lib/api/domain-error";
import { DISPENSE_AUTH } from "@/lib/commercial/dispense";
import { cancelFill, dispenseApprovedFill } from "@/lib/commercial/fill-approval";
import { declineVoidRequest, requestOrVoidFill } from "@/lib/commercial/fill-void";

/**
 * COM-002: pump a fill the client approved, cancel one that hasn't been
 * pumped, or (supervisors with clients:write only) void a dispensed fill with
 * a reason, which reverses the money and tells the client.
 *
 * Q8 (owner decision 2026-12-24): non-owners void only before the fill's
 * station day closes; a non-owner's void above the policy amount becomes a
 * request (202, status VOID_REQUESTED) that a second person approves with
 * `void` or turns down with `decline_void` (the requester may withdraw it).
 */
export const POST = defineRoute({
  auth: DISPENSE_AUTH,
  body: z.object({ action: z.enum(["dispense", "cancel", "void", "decline_void"]), reason: z.string().trim().max(500).optional() }),
  handler: async ({ actor, body, params, meta }) => {
    let result: { id: string; status: string };
    if (body.action === "dispense") {
      result = await dispenseApprovedFill({ tenantId: actor.tenantId, orderId: params.id, actorId: actor.userId });
    } else if (body.action === "void" || body.action === "decline_void") {
      if (!hasPermission(actor, PERMISSIONS.TENANT_CLIENTS_WRITE.key)) {
        throw new DomainError(403, "forbidden", "Only a supervisor who manages client accounts can void a fill.");
      }
      const who = { tenantId: actor.tenantId, userId: actor.userId, isOwner: actor.isOwner };
      result = body.action === "void" ? await requestOrVoidFill(who, params.id, body.reason) : await declineVoidRequest(who, params.id, body.reason);
    } else {
      result = await cancelFill({ tenantId: actor.tenantId, orderId: params.id, actorId: actor.userId, reason: body.reason });
    }
    await audit({ actorType: "TENANT_USER", actorId: actor.userId, tenantId: actor.tenantId, action: result.status === "VOID_REQUESTED" ? "client.fuel_order.void_request" : `client.fuel_order.${body.action}`, targetType: "ClientFuelOrder", targetId: params.id, after: { status: result.status, reason: body.reason ?? null, voidRequestedById: (result as { requestedById?: string | null }).requestedById ?? null }, ip: meta.ip, userAgent: meta.userAgent });
    // Q8: a void waiting for a second person answers 202.
    return result.status === "VOID_REQUESTED" ? ok(result, undefined, 202) : result;
  },
});
