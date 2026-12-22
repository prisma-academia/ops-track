import { z } from "zod";
import { ok } from "@/lib/api/respond";
import { handleError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { requirePlatformActor, PERMISSIONS } from "@/lib/auth/guards";
import { extendSubscription } from "@/lib/billing/console";
import { auditBilling } from "@/lib/billing/console-audit";

const Body = z.object({ days: z.number().int().min(1).max(366), reason: z.string().min(5).max(500) });

/** Goodwill / outage extension of a trial or paid period (reason audited; four-eyes = CON-003). */
export async function POST(request: Request, { params }: { params: Promise<{ tenantId: string }> }) {
  try {
    await requireCsrf(request);
    const { tenantId } = await params;
    const actor = await requirePlatformActor(PERMISSIONS.PLATFORM_BILLING_WRITE.key);
    const body = Body.parse(await request.json());
    const result = await extendSubscription(tenantId, body.days);
    await auditBilling(request, actor, "billing.subscription.extend", { type: "BillingSubscription", tenantId }, { ...body, ...result });
    return ok(result);
  } catch (err) {
    return handleError(err);
  }
}
