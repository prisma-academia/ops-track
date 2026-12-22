import { ok } from "@/lib/api/respond";
import { handleError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { requirePlatformActor, PERMISSIONS } from "@/lib/auth/guards";
import { activateVersion } from "@/lib/billing/console";
import { auditBilling } from "@/lib/billing/console-audit";

/** Activate a DRAFT price version (archives the previous active one). */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireCsrf(request);
    const { id } = await params;
    const actor = await requirePlatformActor(PERMISSIONS.PLATFORM_BILLING_WRITE.key);
    const v = await activateVersion(id);
    await auditBilling(request, actor, "billing.plan.version_activated", { type: "BillingPlanVersion", id });
    return ok({ id: v.id, status: v.status });
  } catch (err) {
    return handleError(err);
  }
}
