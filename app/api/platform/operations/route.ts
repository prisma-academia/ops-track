import { ok } from "@/lib/api/respond";
import { handleError } from "@/lib/api/errors";
import { requirePlatformActor, PERMISSIONS } from "@/lib/auth/guards";
import { operationsOverview } from "@/lib/ops/overview";

/** CON-011: queue health, scheduled jobs, webhook log, switches and maintenance. */
export async function GET(request: Request) {
  try {
    await requirePlatformActor(PERMISSIONS.PLATFORM_ACTIVITY_READ.key);
    const filter = new URL(request.url).searchParams.get("webhooks");
    return ok(await operationsOverview({ webhookFilter: filter === "failed" || filter === "waiting" || filter === "processed" ? filter : "all" }));
  } catch (err) {
    return handleError(err);
  }
}
