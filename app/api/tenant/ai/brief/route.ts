import { ok } from "@/lib/api/respond";
import { handleError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { AuthError, assertTenantOwner, requireTenantActor } from "@/lib/auth/guards";
import { enforceRateLimit } from "@/lib/auth/rate-limit";
import { canReadBrief, latestBrief } from "@/lib/ai/tenant-api";
import { generateMorningBrief } from "@/lib/ai/brief/generate";
import { previousLocalDate } from "@/lib/ai/brief/facts";

export const dynamic = "force-dynamic";

/** AX-1: the latest morning brief (owner, or sales/fleet report readers). */
export async function GET() {
  try {
    const actor = await requireTenantActor();
    if (!canReadBrief(actor)) throw new AuthError(403, "Forbidden.");
    return ok({ brief: await latestBrief(actor.tenantId) });
  } catch (err) {
    return handleError(err);
  }
}

const REBUILD_PRESET = { name: "ai-brief-rebuild", limit: 4, windowSeconds: 3600 };

/** Owner: rebuild yesterday's brief now (also the path when no worker is deployed). */
export async function POST(request: Request) {
  try {
    await requireCsrf(request);
    const actor = await requireTenantActor();
    assertTenantOwner(actor, "Only the workspace owner can rebuild the brief.");
    await enforceRateLimit(REBUILD_PRESET, [actor.tenantId]);
    const outcome = await generateMorningBrief(actor.tenantId, previousLocalDate(new Date()), { force: true });
    return ok({ outcome, brief: await latestBrief(actor.tenantId) });
  } catch (err) {
    return handleError(err);
  }
}
