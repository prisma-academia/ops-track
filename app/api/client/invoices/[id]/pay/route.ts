import { z } from "zod";
import { PAYABLE_INVOICE_STATUSES } from "@/lib/payments/paystack-webhook";
import { prisma } from "@/lib/db/client";
import { requireClientActor } from "@/lib/auth/guards";
import { ok } from "@/lib/api/respond";
import { handleError, DomainError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { initializeTransaction } from "@/lib/paystack";
import { clientPortalCallbackUrl } from "@/lib/payments/callback-url";
import { idempotent } from "@/lib/api/idempotency";

const PayInvoiceSchema = z.object({});

async function postHandler(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    await requireCsrf(request);
    const { id } = await params;
    const actor = await requireClientActor();
    PayInvoiceSchema.parse(await request.json().catch(() => ({})));

    const invoice = await prisma.clientInvoice.findUnique({
      where: { id },
      include: { client: true },
    });

    if (!invoice || invoice.clientId !== actor.clientId || invoice.tenantId !== actor.tenantId) {
      throw new DomainError(404, "not_found", "Invoice not found.");
    }

    if (invoice.status === "PAID") {
      throw new DomainError(400, "already_paid", "This invoice has already been settled.");
    }
    // FIN-001: drafts are not sent yet; cancelled and written-off invoices can't be paid.
    if (!PAYABLE_INVOICE_STATUSES.includes(invoice.status)) {
      throw new DomainError(404, "not_found", "Invoice not found.");
    }

    // SEC-009: callback URL is built on the server (no open redirect).
    const callbackUrl = await clientPortalCallbackUrl(actor.tenantId);

    const paystack = await initializeTransaction({
      email: invoice.client.email,
      // FIN-002: what is still owed on it, not the original total.
      amountInNaira: Math.round((Number(invoice.totalAmount) - Number(invoice.amountPaid)) * 100) / 100,
      callbackUrl,
      metadata: {
        purpose: "INVOICE_PAYMENT",
        clientId: invoice.clientId,
        tenantId: actor.tenantId,
        invoiceId: invoice.id,
      },
    });

    return ok({
      authorization_url: paystack.authorization_url,
      reference: paystack.reference,
      access_code: paystack.access_code,
    });
  } catch (e) {
    return handleError(e);
  }
}

// ARCH-007: a retried submit with the same Idempotency-Key replays the first result.
export const POST = idempotent(postHandler);
