import { z } from "zod";
import { ok } from "@/lib/api/respond";
import { handleError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { audit, requestMeta } from "@/lib/auth/audit";
import { requireBillingOwner } from "@/lib/billing/tenant-api";
import { cancelSubscription } from "@/lib/billing/subscribe";

const Body = z.object({
  reason: z.enum(["too_expensive", "missing_features", "switching", "closing_business", "temporary", "other"]),
  comment: z.string().max(1000).optional(),
});

/** BIL-011: cancel. A paid period runs to its end; data stays exportable. */
export async function POST(request: Request) {
  try {
    await requireCsrf(request);
    const actor = await requireBillingOwner();
    const body = Body.parse(await request.json());
    const result = await cancelSubscription(actor.tenantId);
    const meta = requestMeta(request);
    await audit({
      actorType: "TENANT_USER",
      actorId: actor.userId,
      tenantId: actor.tenantId,
      action: "billing.cancel",
      targetType: "BillingSubscription",
      after: { ...body, ...result },
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    return ok(result);
  } catch (err) {
    return handleError(err);
  }
}
