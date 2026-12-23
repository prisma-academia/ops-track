import { PERMISSIONS } from "@/lib/auth/guards";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { prepareSettlement } from "@/lib/fleet/settlement";

/** FLT-005: compute (or recompute) a finished trip's settlement. */
export const POST = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_FLEET_PAYMENTS_WRITE.key, module: "FLEET" },
  handler: async ({ actor, params, meta }) => {
    const id = params.id;
    const settlement = await prepareSettlement(actor, id);
    await audit({
      module: "FLEET",
      actorType: "TENANT_USER",
      actorId: actor.userId,
      action: "trip_settlement.prepare",
      tenantId: actor.tenantId,
      targetType: "TripSettlement",
      targetId: settlement.id,
      after: { transportId: id, feeGross: Number(settlement.feeGross), deductionsTotal: Number(settlement.deductionsTotal), feeNet: Number(settlement.feeNet) } as object,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    return { settlement };
  },
});
