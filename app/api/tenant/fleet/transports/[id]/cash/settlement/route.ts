import { PERMISSIONS } from "@/lib/auth/guards";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { SettleCash, reopenTripCash, settleTripCash } from "@/lib/fleet/trip-cash";

/** FLT-010: settle the driver's cash on a finished trip (advanced − spent, due either way). */
export const POST = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_FLEET_PAYMENTS_WRITE.key, module: "FLEET" },
  body: SettleCash,
  status: 201,
  handler: async ({ actor, body, params, meta }) => {
    const id = (params as { id: string }).id;
    const s = await settleTripCash(actor, id, body);
    await audit({
      module: "FLEET", actorType: "TENANT_USER", actorId: actor.userId, tenantId: actor.tenantId, action: "trip_cash.settle",
      targetType: "TripCashSettlement", targetId: s.id,
      after: { transportId: id, advanced: Number(s.advanced), spent: Number(s.spent), balance: Number(s.balance), method: s.method, missingReceipts: s.missingReceipts },
      ip: meta.ip, userAgent: meta.userAgent,
    });
    return { settlement: { id: s.id, balance: Number(s.balance), method: s.method } };
  },
});

/** FLT-010: reopen a settled trip's cash so its lines can be corrected. */
export const DELETE = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_FLEET_PAYMENTS_WRITE.key, module: "FLEET" },
  handler: async ({ actor, params, meta }) => {
    const id = (params as { id: string }).id;
    const s = await reopenTripCash(actor, id);
    await audit({
      module: "FLEET", actorType: "TENANT_USER", actorId: actor.userId, tenantId: actor.tenantId, action: "trip_cash.reopen",
      targetType: "TripCashSettlement", targetId: s.id,
      before: { advanced: Number(s.advanced), spent: Number(s.spent), balance: Number(s.balance), method: s.method, settledAt: s.settledAt.toISOString(), settledById: s.settledById },
      ip: meta.ip, userAgent: meta.userAgent,
    });
    return { reopened: true };
  },
});
