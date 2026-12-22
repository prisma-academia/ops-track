import { z } from "zod";
import { ok } from "@/lib/api/respond";
import { handleError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { requirePlatformActor, PERMISSIONS } from "@/lib/auth/guards";
import { giftPlan } from "@/lib/billing/console";
import { auditBilling } from "@/lib/billing/console-audit";

const Body = z.object({ planCode: z.string().min(1).max(40), months: z.number().int().min(1).max(24), reason: z.string().min(5).max(500) });

/** Gift N months of a plan at no charge (partners, pilots, goodwill); reason audited. */
export async function POST(request: Request, { params }: { params: Promise<{ tenantId: string }> }) {
  try {
    await requireCsrf(request);
    const { tenantId } = await params;
    const actor = await requirePlatformActor(PERMISSIONS.PLATFORM_BILLING_WRITE.key);
    const body = Body.parse(await request.json());
    const result = await giftPlan(tenantId, body.planCode, body.months);
    await auditBilling(request, actor, "billing.subscription.gift", { type: "BillingSubscription", tenantId }, { ...body, ...result });
    return ok(result);
  } catch (err) {
    return handleError(err);
  }
}
