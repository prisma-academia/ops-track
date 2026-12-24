import { PERMISSIONS } from "@/lib/auth/guards";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { DecideDispute, decideDispute } from "@/lib/fleet/settlement-disputes";
import { notifyDisputeDecided } from "@/lib/fleet/transporter-portal/dispute-alerts";

/**
 * Q20: decide a dispute on an approved settlement. Accept with a signed
 * adjustment (> 0 more owed to the transporter) that lands on the next
 * statement and posts to the ledger, or reject with a note.
 */
export const PATCH = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_FLEET_PAYMENTS_WRITE.key, module: "FLEET" },
  body: DecideDispute,
  handler: async ({ actor, body, params, meta }) => {
    const { before, dispute } = await decideDispute(actor, params.disputeId, body);
    await audit({
      module: "FLEET", actorType: "TENANT_USER", actorId: actor.userId, tenantId: actor.tenantId, action: `settlement_dispute.${body.decision}`,
      targetType: "SettlementDispute", targetId: dispute.id,
      before: { status: before.status, settlementId: before.settlementId },
      after: { status: dispute.status, adjustment: dispute.adjustment, note: dispute.decisionNote },
      ip: meta.ip, userAgent: meta.userAgent,
    });
    // Q20 follow-up: tell the transporter (e-mail, WhatsApp when set up). Best effort.
    await notifyDisputeDecided(actor.tenantId, dispute.id);
    return { dispute };
  },
});
