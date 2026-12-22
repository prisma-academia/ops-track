import { ok } from "@/lib/api/respond";
import { handleError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { requirePlatformActor, PERMISSIONS } from "@/lib/auth/guards";
import { retryWebhookEvent } from "@/lib/billing/console";
import { auditBilling } from "@/lib/billing/console-audit";

/** BIL-014: re-run a stored provider event that failed to process. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireCsrf(request);
    const { id } = await params;
    const actor = await requirePlatformActor(PERMISSIONS.PLATFORM_BILLING_WRITE.key);
    const outcome = await retryWebhookEvent(id);
    await auditBilling(request, actor, "billing.webhook.retry", { type: "WebhookEvent", id }, { outcome });
    return ok({ outcome });
  } catch (err) {
    return handleError(err);
  }
}
