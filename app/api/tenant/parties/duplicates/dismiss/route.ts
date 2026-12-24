import { z } from "zod";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { dismissDuplicate } from "@/lib/parties/service";
import { PARTY_OWNER_ONLY } from "@/lib/parties/access";

/** DM-004: "not the same business": the assistant stops suggesting this pair. */
export const POST = defineRoute({
  auth: { kind: "tenant", ownerOnly: true, forbiddenMessage: PARTY_OWNER_ONLY },
  body: z.object({ aId: z.string().min(1), bId: z.string().min(1) }),
  handler: async ({ actor, body, meta }) => {
    const result = await dismissDuplicate({ tenantId: actor.tenantId, aId: body.aId, bId: body.bId, actorId: actor.userId });
    await audit({ actorType: "TENANT_USER", actorId: actor.userId, tenantId: actor.tenantId, action: "party.duplicate_dismissed", targetType: "Party", targetId: result.partyAId, after: result, ip: meta.ip, userAgent: meta.userAgent });
    return result;
  },
});
