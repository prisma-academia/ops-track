import { prisma } from "@/lib/db/client";
import { ok } from "@/lib/api/respond";
import { handleError, DomainError } from "@/lib/api/errors";
import { invoiceJson, requireBillingOwner } from "@/lib/billing/tenant-api";
import { koboJson } from "@/lib/billing/money";

export const dynamic = "force-dynamic";

/** Invoice with lines and the latest payment attempt (the pay screen polls this). */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    await requireBillingOwner();
    const inv = await prisma.billingInvoice.findUnique({
      where: { id },
      include: { lines: true, attempts: { orderBy: { attempt: "desc" }, take: 1 } },
    });
    if (!inv) throw new DomainError(404, "not_found", "Invoice not found.");
    const a = inv.attempts[0];
    return ok({
      ...invoiceJson(inv),
      latestAttempt: a
        ? {
            status: a.status,
            reference: a.reference,
            amountKobo: koboJson(a.amountKobo),
            amountReceivedKobo: koboJson(a.amountReceivedKobo),
            checkoutUrl: a.checkoutUrl,
            expiresAt: a.expiresAt?.toISOString() ?? null,
          }
        : null,
    });
  } catch (err) {
    return handleError(err);
  }
}
