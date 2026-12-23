import { PERMISSIONS } from "@/lib/auth/guards";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { AddCashLine, addCashLine, tripCash } from "@/lib/fleet/trip-cash";

/** FLT-010: the driver's advances and spending on a trip, the balance and the settlement. */
export const GET = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_FLEET_TRANSPORTS_READ.key, module: "FLEET" },
  handler: async ({ actor, params }) => ({ cash: await tripCash(actor.tenantId, (params as { id: string }).id) }),
});

/** FLT-010: record an advance handed to the driver, or an expense they paid (with its receipt). */
export const POST = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_FLEET_TRANSPORTS_WRITE.key, module: "FLEET" },
  body: AddCashLine,
  status: 201,
  handler: async ({ actor, body, params, meta }) => {
    const id = (params as { id: string }).id;
    const line = await addCashLine(actor, id, body);
    await audit({
      module: "FLEET", actorType: "TENANT_USER", actorId: actor.userId, tenantId: actor.tenantId, action: `trip_cash.${body.kind.toLowerCase()}`,
      targetType: "TripCashLine", targetId: line.id, after: { transportId: id, category: body.category, amount: body.amount, receipt: !!body.receiptRef }, ip: meta.ip, userAgent: meta.userAgent,
    });
    return { line };
  },
});
