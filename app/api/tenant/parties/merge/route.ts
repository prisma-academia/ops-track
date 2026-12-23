import { z } from "zod";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { mergeParties } from "@/lib/parties/service";
import { PARTY_OWNER_ONLY } from "@/lib/parties/access";

/**
 * DM-004: confirm two counterparties are one. The merged party's roles (and
 * the ledger lines tagged through them) move to the kept one; no money moves
 * and no legacy record changes. The audit entry lists the roles that moved.
 */
export const POST = defineRoute({
  auth: { kind: "tenant", ownerOnly: true, forbiddenMessage: PARTY_OWNER_ONLY },
  body: z.object({ keepId: z.string().min(1), mergeId: z.string().min(1) }),
  handler: async ({ actor, body, meta }) => {
    const result = await mergeParties({ tenantId: actor.tenantId, keepId: body.keepId, mergeId: body.mergeId, actorId: actor.userId });
    await audit({ actorType: "TENANT_USER", actorId: actor.userId, tenantId: actor.tenantId, action: "party.merge", targetType: "Party", targetId: body.keepId, after: { mergedId: body.mergeId, movedRoleIds: result.movedRoleIds, filled: result.filled }, ip: meta.ip, userAgent: meta.userAgent });
    return { party: result.party, movedRoles: result.movedRoleIds.length };
  },
});
