import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/guards";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { actOnAccount } from "@/lib/commercial/onboarding";
import { notifyApplicationDecision } from "@/lib/commercial/onboarding-notify";

/** COM-001: review a client application (approve with terms, decline), reopen, or close an account. */
export const POST = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_CLIENTS_WRITE.key, module: "STATION" },
  body: z.object({
    action: z.enum(["approve", "decline", "reopen", "close"]),
    reason: z.string().trim().max(500).optional(),
    terms: z.object({
      billingModel: z.enum(["PREPAID", "POSTPAID"]),
      creditLimit: z.coerce.number().min(0).max(1_000_000_000).optional(),
      billingCycleDays: z.coerce.number().int().min(7).max(90).optional(),
    }).optional(),
  }),
  handler: async ({ actor, body, params, meta }) => {
    const client = await actOnAccount({ tenantId: actor.tenantId, clientId: params.id, actorId: actor.userId, ...body });
    await audit({
      actorType: "TENANT_USER", actorId: actor.userId, tenantId: actor.tenantId,
      action: `client.account_${body.action}`, targetType: "Client", targetId: params.id,
      after: { accountStage: client.accountStage, billingModel: client.billingModel, creditLimit: client.creditLimit.toString() }, ip: meta.ip, userAgent: meta.userAgent,
    });
    // The client hears about the decision by e-mail (best-effort).
    if (body.action === "approve" || body.action === "decline") await notifyApplicationDecision(actor.tenantId, params.id, body.action);
    return { client };
  },
});
