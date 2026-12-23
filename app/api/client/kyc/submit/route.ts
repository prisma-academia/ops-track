import { requireClientActor } from "@/lib/auth/guards";
import { ok } from "@/lib/api/respond";
import { handleError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { actOnAccount } from "@/lib/commercial/onboarding";

/** COM-001: send the application to the tenant for review (all required documents first). */
export async function POST(request: Request) {
  try {
    await requireCsrf(request);
    const actor = await requireClientActor();
    const client = await actOnAccount({ tenantId: actor.tenantId, clientId: actor.clientId, action: "submit", actorId: actor.clientId });
    return ok({ accountStage: client.accountStage });
  } catch (e) {
    return handleError(e);
  }
}
