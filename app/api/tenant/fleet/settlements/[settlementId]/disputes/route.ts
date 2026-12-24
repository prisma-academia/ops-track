import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/guards";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { raiseApprovedDispute } from "@/lib/fleet/settlement-disputes";

/** Q20: staff record a transporter's dispute on an approved settlement (for example one phoned in). */
export const POST = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_FLEET_PAYMENTS_WRITE.key, module: "FLEET" },
  body: z.object({ reason: z.string().trim().min(5).max(2000) }),
  status: 201,
  handler: async ({ actor, body, params, meta }) => {
    const { dispute, settlement } = await raiseApprovedDispute({ tenantId: actor.tenantId, settlementId: params.settlementId, reason: body.reason, staffUserId: actor.userId });
    await audit({
      module: "FLEET", actorType: "TENANT_USER", actorId: actor.userId, tenantId: actor.tenantId, action: "settlement_dispute.raise",
      targetType: "SettlementDispute", targetId: dispute.id,
      after: { settlementId: settlement.id, reason: dispute.reason, transporterId: settlement.transporterId, onBehalf: true },
      ip: meta.ip, userAgent: meta.userAgent,
    });
    return { dispute };
  },
});
