import { z } from "zod";
import { ok } from "@/lib/api/respond";
import { handleError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { requirePlatformActor, PERMISSIONS } from "@/lib/auth/guards";
import { setPlanStatus } from "@/lib/billing/console";
import { auditBilling } from "@/lib/billing/console-audit";

const Body = z.object({ status: z.enum(["DRAFT", "ACTIVE", "ARCHIVED"]) });

/** Publish / withdraw a plan from the tenant catalogue. */
export async function PATCH(request: Request, { params }: { params: Promise<{ code: string }> }) {
  try {
    await requireCsrf(request);
    const { code } = await params;
    const actor = await requirePlatformActor(PERMISSIONS.PLATFORM_BILLING_WRITE.key);
    const body = Body.parse(await request.json());
    const plan = await setPlanStatus(code, body.status);
    await auditBilling(request, actor, "billing.plan.status", { type: "BillingPlan", id: plan.id }, body);
    return ok({ code: plan.code, status: plan.status });
  } catch (err) {
    return handleError(err);
  }
}
