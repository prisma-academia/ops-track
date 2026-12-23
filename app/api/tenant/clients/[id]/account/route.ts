import { z } from "zod";
import { requireTenantActor, PERMISSIONS } from "@/lib/auth/guards";
import { audit, requestMeta } from "@/lib/auth/audit";
import { ok } from "@/lib/api/respond";
import { handleError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { actOnAccount } from "@/lib/commercial/onboarding";

const Body = z.object({
  action: z.enum(["approve", "decline", "reopen", "close"]),
  reason: z.string().trim().max(500).optional(),
  terms: z.object({
    billingModel: z.enum(["PREPAID", "POSTPAID"]),
    creditLimit: z.coerce.number().min(0).max(1_000_000_000).optional(),
    billingCycleDays: z.coerce.number().int().min(7).max(90).optional(),
  }).optional(),
});

/** COM-001: review a client application (approve with terms, decline), reopen, or close an account. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireCsrf(request);
    const { id } = await params;
    const actor = await requireTenantActor(PERMISSIONS.TENANT_CLIENTS_WRITE.key, "STATION");
    const body = Body.parse(await request.json());
    const client = await actOnAccount({ tenantId: actor.tenantId, clientId: id, actorId: actor.userId, ...body });
    const meta = requestMeta(request);
    await audit({
      actorType: "TENANT_USER", actorId: actor.userId, tenantId: actor.tenantId,
      action: `client.account_${body.action}`, targetType: "Client", targetId: id,
      after: { accountStage: client.accountStage, billingModel: client.billingModel, creditLimit: client.creditLimit.toString() }, ip: meta.ip, userAgent: meta.userAgent,
    });
    return ok({ client });
  } catch (e) {
    return handleError(e);
  }
}
