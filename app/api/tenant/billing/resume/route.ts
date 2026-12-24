import { ok } from "@/lib/api/respond";
import { handleError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { audit, requestMeta } from "@/lib/auth/audit";
import { requireBillingOwner } from "@/lib/billing/tenant-api";
import { resumeSubscription } from "@/lib/billing/subscribe";

/** Undo a pending cancellation before the period ends. */
export async function POST(request: Request) {
  try {
    await requireCsrf(request);
    const actor = await requireBillingOwner();
    await resumeSubscription(actor.tenantId);
    const meta = requestMeta(request);
    await audit({
      actorType: "TENANT_USER",
      actorId: actor.userId,
      tenantId: actor.tenantId,
      action: "billing.resume",
      targetType: "BillingSubscription",
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    return ok({ resumed: true });
  } catch (err) {
    return handleError(err);
  }
}
