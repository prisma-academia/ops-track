import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { ensurePaymentCode } from "@/lib/commercial/payment-code";

/** FIN-009 (D-06): the client's transfer code (created on first use; `rotate` issues a new one and the old one stops matching). */
export const POST = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_CLIENTS_WRITE.key, module: "STATION" },
  body: z.object({ rotate: z.boolean().optional() }),
  handler: async ({ actor, body, params, meta }) => {
    const id = (params as { id: string }).id;
    const result = await ensurePaymentCode(actor.tenantId, id, { rotate: body.rotate });
    if (result.created) {
      await audit({
        actorType: "TENANT_USER", actorId: actor.userId, tenantId: actor.tenantId,
        action: result.previous ? "client.payment_code_rotated" : "client.payment_code_created", targetType: "Client", targetId: id,
        before: result.previous ? { paymentCode: result.previous } : undefined, after: { paymentCode: result.code },
        ip: meta.ip, userAgent: meta.userAgent, module: "STATION",
      });
    }
    return { code: result.code, created: result.created };
  },
});
