import { z } from "zod";
import { prisma } from "@/lib/db/client";
import { ok } from "@/lib/api/respond";
import { handleError, DomainError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { audit, requestMeta } from "@/lib/auth/audit";
import { payerFor, requireBillingOwner } from "@/lib/billing/tenant-api";
import { startInvoicePayment } from "@/lib/billing/checkout";
import { settleInvoiceFromCredit } from "@/lib/billing/credit";
import { invalidateTenantAccess } from "@/lib/billing/access";

const Body = z.object({ method: z.enum(["transfer", "checkout", "credit"]).default("transfer") });

/**
 * BIL-007: pay an invoice. transfer/checkout → Yusr (the response has both
 * the hosted checkout URL and the in-app transfer details); credit → settle
 * from the tenant's OpsTrack credit when it covers the whole amount.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireCsrf(request);
    const { id } = await params;
    const actor = await requireBillingOwner();
    const body = Body.parse(await request.json().catch(() => ({})));
    const inv = await prisma.billingInvoice.findUnique({ where: { id }, select: { id: true } });
    if (!inv) throw new DomainError(404, "not_found", "Invoice not found.");
    const meta = requestMeta(request);

    if (body.method === "credit") {
      const r = await settleInvoiceFromCredit(id);
      if (r === "insufficient") throw new DomainError(409, "insufficient_credit", "Your credit does not cover this invoice.");
      if (r === "not_open") throw new DomainError(409, "invoice_not_payable", "This invoice is not open for payment.");
      invalidateTenantAccess(actor.tenantId);
      await audit({ actorType: "TENANT_USER", actorId: actor.userId, tenantId: actor.tenantId, action: "billing.pay_from_credit", targetType: "BillingInvoice", targetId: id, ip: meta.ip, userAgent: meta.userAgent });
      return ok({ settled: true });
    }
    const instructions = await startInvoicePayment(id, await payerFor(actor));
    await audit({ actorType: "TENANT_USER", actorId: actor.userId, tenantId: actor.tenantId, action: "billing.payment_started", targetType: "BillingInvoice", targetId: id, after: { reference: instructions.reference }, ip: meta.ip, userAgent: meta.userAgent });
    return ok(instructions);
  } catch (err) {
    return handleError(err);
  }
}
