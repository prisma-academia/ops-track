import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { PARTY_OWNER_ONLY } from "@/lib/parties/access";
import { unmergeParty } from "@/lib/parties/manage";

/**
 * DM-004: undo a merge. `id` is the merged counterparty; it comes back with
 * the roles the merge moved, and fields the merge filled on the survivor are
 * cleared if unchanged since. No money moves. Owner only; audited.
 */
export const POST = defineRoute({
  auth: { kind: "tenant", ownerOnly: true, forbiddenMessage: PARTY_OWNER_ONLY },
  handler: async ({ actor, params, meta }) => {
    const result = await unmergeParty({ tenantId: actor.tenantId, mergedId: params.id, actorId: actor.userId });
    await audit({ actorType: "TENANT_USER", actorId: actor.userId, tenantId: actor.tenantId, action: "party.unmerge", targetType: "Party", targetId: params.id, after: result, ip: meta.ip, userAgent: meta.userAgent });
    return result;
  },
});
