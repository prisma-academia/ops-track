import { ok } from "@/lib/api/respond";
import { handleError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { requirePlatformActor, PERMISSIONS } from "@/lib/auth/guards";
import { BillingPolicySchema, getBillingPolicy, setBillingPolicy } from "@/lib/billing/policy";
import { auditBilling } from "@/lib/billing/console-audit";

export const dynamic = "force-dynamic";

/** Console: trial length, grace days, cancel windows, forecourt capture grace. */
export async function GET() {
  try {
    await requirePlatformActor(PERMISSIONS.PLATFORM_BILLING_READ.key);
    return ok(await getBillingPolicy(0));
  } catch (err) {
    return handleError(err);
  }
}

export async function PATCH(request: Request) {
  try {
    await requireCsrf(request);
    const actor = await requirePlatformActor(PERMISSIONS.PLATFORM_BILLING_WRITE.key);
    const input = BillingPolicySchema.partial().parse(await request.json());
    const result = await setBillingPolicy(input, actor.userId);
    await auditBilling(request, actor, "billing.policy.update", { type: "PlatformSetting", id: "billing.policy" }, result);
    return ok(result.after);
  } catch (err) {
    return handleError(err);
  }
}
