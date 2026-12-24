import { prisma } from "@/lib/db/client";
import { ledgerSourcesRepo } from "@/lib/db/repositories/ledger-sources";
import { logger } from "@/lib/logger";
import { getTenantPolicy } from "@/lib/tenant/policy";
import { businessDateOf } from "@/lib/shared/time";
import { postEvent } from "./events";
import { invoiceAdjusted } from "./posting-rules";

/**
 * Q1/Q2 (FIN-001/FIN-002): post a credit note or write-off on a client
 * invoice (rule `invoiceAdjusted`). Runs after the adjustment commits;
 * idempotent per adjustment (`invoice-adjustment:<id>`), so `ledger:sync`
 * can catch up one that failed. A VAT reversal's negative tax entry is
 * pointed at the same journal (it carries the Dr 2200 line).
 */
export async function syncInvoiceAdjustment(id: string) {
  const a = await ledgerSourcesRepo().clientInvoiceAdjustment(id);
  if (!a) return null;
  const policy = await getTenantPolicy(a.tenantId);
  const label = a.number ?? `Write-off of ${a.invoice.invoiceNumber}`;
  const posted = await postEvent(
    invoiceAdjusted({ kind: a.kind, amount: a.amount.toString(), vatAmount: a.vatAmount.toString(), vatReversed: a.vatReversed, clientId: a.clientId, memo: label }),
    {
      tenantId: a.tenantId,
      businessDate: businessDateOf(a.createdAt, policy.timezone),
      idempotencyKey: `invoice-adjustment:${a.id}`,
      sourceId: a.invoiceId,
      createdById: a.createdById,
      description: `${label} on ${a.invoice.invoiceNumber}: ${a.reason}`.slice(0, 500),
    },
  );
  if (posted && a.journalId !== posted.id) {
    await prisma.clientInvoiceAdjustment.updateMany({ where: { id: a.id, tenantId: a.tenantId }, data: { journalId: posted.id } });
    await prisma.taxEntry.updateMany({ where: { tenantId: a.tenantId, sourceType: "ClientInvoiceAdjustment", sourceId: a.id }, data: { journalId: posted.id } });
  }
  return posted;
}

/** After commit: post, but never fail the request over it (`npm run ledger:sync` catches up). */
export async function postInvoiceAdjustmentQuietly(id: string | null | undefined) {
  if (!id) return;
  try {
    await syncInvoiceAdjustment(id);
  } catch (err) {
    logger.error({ err, adjustmentId: id }, "ledger_invoice_adjustment_post_failed");
  }
}
