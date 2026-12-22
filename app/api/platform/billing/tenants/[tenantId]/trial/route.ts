import { z } from "zod";
import { ok } from "@/lib/api/respond";
import { handleError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { requirePlatformActor, PERMISSIONS } from "@/lib/auth/guards";
import { grantTrial } from "@/lib/billing/console";
import { auditBilling } from "@/lib/billing/console-audit";

const Body = z.object({ days: z.number().int().min(1).max(90), reason: z.string().min(5).max(500) });

/** Start a fresh trial (never for a paying workspace); reason audited. */
export async function POST(request: Request, { params }: { params: Promise<{ tenantId: string }> }) {
  try {
    await requireCsrf(request);
    const { tenantId } = await params;
    const actor = await requirePlatformActor(PERMISSIONS.PLATFORM_BILLING_WRITE.key);
    const body = Body.parse(await request.json());
    const result = await grantTrial(tenantId, body.days);
    await auditBilling(request, actor, "billing.subscription.trial", { type: "BillingSubscription", tenantId }, { ...body, ...result });
    return ok(result);
  } catch (err) {
    return handleError(err);
  }
}
