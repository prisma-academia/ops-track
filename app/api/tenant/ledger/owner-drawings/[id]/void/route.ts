import { z } from "zod";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { voidOwnerDrawing } from "@/lib/ledger/owner-drawings";

/** FIN-004: void an owner drawing by reversing its journal (owner only, reason required). */
export const POST = defineRoute({
  auth: { kind: "tenant", ownerOnly: true, forbiddenMessage: "Only the business owner can void owner drawings." },
  body: z.object({ reason: z.string().trim().min(3, "Give a reason for the void.").max(300) }),
  handler: async ({ actor, body, params, meta }) => {
    const id = (params as { id: string }).id;
    const reversal = await voidOwnerDrawing({ tenantId: actor.tenantId, journalId: id, reason: body.reason, actorId: actor.userId });
    await audit({
      actorType: "TENANT_USER", actorId: actor.userId, tenantId: actor.tenantId,
      action: "owner_drawing.void", targetType: "Journal", targetId: id,
      after: { reversalNumber: reversal.number, reason: body.reason }, ip: meta.ip, userAgent: meta.userAgent,
    });
    return { reversal: { id: reversal.id, number: reversal.number } };
  },
});
