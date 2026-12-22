import { ok } from "@/lib/api/respond";
import { handleError } from "@/lib/api/errors";
import { requirePlatformActor, PERMISSIONS } from "@/lib/auth/guards";
import { tenantBillingDetail } from "@/lib/billing/console";

export const dynamic = "force-dynamic";

export async function GET(_request: Request, { params }: { params: Promise<{ tenantId: string }> }) {
  try {
    const { tenantId } = await params;
    await requirePlatformActor(PERMISSIONS.PLATFORM_BILLING_READ.key);
    return ok(await tenantBillingDetail(tenantId));
  } catch (err) {
    return handleError(err);
  }
}
