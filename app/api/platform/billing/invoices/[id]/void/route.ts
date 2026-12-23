import { z } from "zod";
import { ok } from "@/lib/api/respond";
import { handleError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { requirePlatformActor, PERMISSIONS } from "@/lib/auth/guards";
import { voidInvoice } from "@/lib/billing/console-invoices";
import { auditBilling } from "@/lib/billing/console-audit";

const Body = z.object({ reason: z.string().min(5).max(500) });

/** CON-004: void an unpaid invoice (reason required and audited). */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireCsrf(request);
    const { id } = await params;
    const actor = await requirePlatformActor(PERMISSIONS.PLATFORM_BILLING_WRITE.key);
    const body = Body.parse(await request.json());
    const result = await voidInvoice(id, body.reason, actor.userId);
    await auditBilling(request, actor, "billing.invoice.void", { type: "BillingInvoice", id, tenantId: result.after.tenantId }, { ...result, reason: body.reason });
    return ok(result.after);
  } catch (err) {
    return handleError(err);
  }
}
