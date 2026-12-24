import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/guards";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { actOnAccount, setAccountSuspension } from "@/lib/commercial/onboarding";
import { notifyAccountChange } from "@/lib/commercial/onboarding-notify";

/** COM-001: review a client application (approve with terms, decline), reopen, close, suspend or reactivate an account. */
export const POST = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_CLIENTS_WRITE.key, module: "STATION" },
  body: z.object({
    action: z.enum(["approve", "decline", "reopen", "close", "suspend", "reactivate"]),
    reason: z.string().trim().max(500).optional(),
    terms: z.object({
      billingModel: z.enum(["PREPAID", "POSTPAID"]),
      creditLimit: z.coerce.number().min(0).max(1_000_000_000).optional(),
      billingCycleDays: z.coerce.number().int().min(7).max(90).optional(),
    }).optional(),
  }),
  handler: async ({ actor, body, params, meta }) => {
    const client =
      body.action === "suspend" || body.action === "reactivate"
        ? await setAccountSuspension({ tenantId: actor.tenantId, clientId: params.id, actorId: actor.userId, action: body.action, reason: body.reason })
        : await actOnAccount({ tenantId: actor.tenantId, clientId: params.id, actorId: actor.userId, ...body, action: body.action });
    await audit({
      actorType: "TENANT_USER", actorId: actor.userId, tenantId: actor.tenantId,
      action: `client.account_${body.action}`, targetType: "Client", targetId: params.id,
      after: { accountStage: client.accountStage, status: client.status, billingModel: client.billingModel, creditLimit: client.creditLimit.toString() }, ip: meta.ip, userAgent: meta.userAgent,
    });
    // The client hears about every account change by e-mail (best-effort).
    await notifyAccountChange(actor.tenantId, params.id, body.action);
    return { client };
  },
});
