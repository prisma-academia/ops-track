import { z } from "zod";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { voidRemittance } from "@/lib/tax/remittances";

/** FIN-011: void a wrongly recorded tax payment (owner only; its journal is reversed today). */
export const POST = defineRoute({
  auth: { kind: "tenant", ownerOnly: true, forbiddenMessage: "Only the business owner can void tax payments." },
  body: z.object({ reason: z.string().trim().min(3).max(300) }),
  handler: async ({ actor, body, params, meta }) => {
    const id = (params as { id: string }).id;
    const remittance = await voidRemittance(actor.tenantId, actor.userId, id, body.reason);
    await audit({
      actorType: "TENANT_USER", actorId: actor.userId, tenantId: actor.tenantId,
      action: "tax.remittance_void", targetType: "TaxRemittance", targetId: id,
      after: { reason: body.reason, voidedAt: remittance.voidedAt }, ip: meta.ip, userAgent: meta.userAgent,
    });
    return { remittance };
  },
});
