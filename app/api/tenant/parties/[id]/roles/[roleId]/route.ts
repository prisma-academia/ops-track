import { z } from "zod";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { PARTY_OWNER_ONLY } from "@/lib/parties/access";
import { setPartyRoleActive } from "@/lib/parties/manage";

/** DM-004: switch a counterparty's role off or on (the link and its balances stay). Owner only; audited. */
export const PATCH = defineRoute({
  auth: { kind: "tenant", ownerOnly: true, forbiddenMessage: PARTY_OWNER_ONLY },
  body: z.object({ active: z.boolean() }),
  handler: async ({ actor, body, params, meta }) => {
    const result = await setPartyRoleActive(actor.tenantId, params.id, params.roleId, body.active);
    await audit({ actorType: "TENANT_USER", actorId: actor.userId, tenantId: actor.tenantId, action: body.active ? "party.role.activate" : "party.role.deactivate", targetType: "PartyRole", targetId: params.roleId, after: { partyId: params.id, active: body.active }, ip: meta.ip, userAgent: meta.userAgent });
    return result;
  },
});
