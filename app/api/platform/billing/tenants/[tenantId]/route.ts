import { ok } from "@/lib/api/respond";
import { handleError } from "@/lib/api/errors";
import { requirePlatformActor, PERMISSIONS } from "@/lib/auth/guards";
import { tenantBillingDetail } from "@/lib/billing/console";
import { tenantCoupons } from "@/lib/billing/coupons";

export const dynamic = "force-dynamic";

export async function GET(_request: Request, { params }: { params: Promise<{ tenantId: string }> }) {
  try {
    const { tenantId } = await params;
    await requirePlatformActor(PERMISSIONS.PLATFORM_BILLING_READ.key);
    const [detail, coupons] = await Promise.all([tenantBillingDetail(tenantId), tenantCoupons(tenantId)]);
    return ok({ ...detail, coupons });
  } catch (err) {
    return handleError(err);
  }
}
