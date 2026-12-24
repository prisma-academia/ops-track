import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { PARTY_OWNER_ONLY } from "@/lib/parties/access";
import { addPartyRole, RoleInput } from "@/lib/parties/manage";

/** DM-004: add a role to a counterparty by hand (no legacy record behind it). Owner only; audited. */
export const POST = defineRoute({
  auth: { kind: "tenant", ownerOnly: true, forbiddenMessage: PARTY_OWNER_ONLY },
  body: RoleInput,
  status: 201,
  handler: async ({ actor, body, params, meta }) => {
    const role = await addPartyRole(actor.tenantId, params.id, body);
    await audit({ actorType: "TENANT_USER", actorId: actor.userId, tenantId: actor.tenantId, action: "party.role.add", targetType: "PartyRole", targetId: role.id, after: { partyId: params.id, role: role.role, terms: body.terms }, ip: meta.ip, userAgent: meta.userAgent });
    return { role };
  },
});
