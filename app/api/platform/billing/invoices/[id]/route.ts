import { ok } from "@/lib/api/respond";
import { handleError } from "@/lib/api/errors";
import { requirePlatformActor, PERMISSIONS } from "@/lib/auth/guards";
import { invoiceDetail } from "@/lib/billing/console-invoices";

export const dynamic = "force-dynamic";

/** CON-004: one invoice with its lines and Yusr payment attempts. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    await requirePlatformActor(PERMISSIONS.PLATFORM_BILLING_READ.key);
    return ok(await invoiceDetail(id));
  } catch (err) {
    return handleError(err);
  }
}
