import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { clientCan, type ClientActor } from "@/lib/auth/permissions";
import { documentPdf, documentRef } from "@/lib/documents/service";
import type { DocumentKind } from "@/lib/documents/tokens";

/**
 * COM-004: the same server-made PDFs the staff print (UX-010), opened from
 * the client portal. A client only gets its own documents:
 *
 *  - invoice: an issued invoice of the account (drafts and cancelled ones stay hidden, as on the Invoices page),
 *  - receipt: a fill of the account that was dispensed (or voided after),
 *  - statement: the account itself (`id` is "me"), for the roles that may download the statement CSV,
 *  - credit_note (R2-1): a credit note on one of the account's visible invoices.
 *
 * Anything else reads as not found, so the route says nothing about other accounts.
 */
export const CLIENT_DOCUMENT_KINDS = ["invoice", "receipt", "statement", "credit_note"] as const satisfies readonly DocumentKind[];
export type ClientDocumentKind = (typeof CLIENT_DOCUMENT_KINDS)[number];

const VISIBLE_INVOICE = ["ISSUED", "UNPAID", "PART_PAID", "OVERDUE", "PAID", "WRITTEN_OFF"] as const;

async function assertOwn(actor: ClientActor, kind: ClientDocumentKind, id: string): Promise<string> {
  const own = { tenantId: actor.tenantId, clientId: actor.clientId };
  if (kind === "statement") {
    if (id !== "me" && id !== actor.clientId) throw new DomainError(404, "not_found", "Document not found.");
    if (!clientCan(actor, "billing")) throw new DomainError(403, "client_role_forbidden", "Your role can't download the statement. Ask your account admin.");
    return actor.clientId;
  }
  if (kind === "invoice") {
    const inv = await prisma.clientInvoice.findFirst({ where: { id, ...own, status: { in: [...VISIBLE_INVOICE] } }, select: { id: true } });
    if (!inv) throw new DomainError(404, "not_found", "Invoice not found.");
    return inv.id;
  }
  if (kind === "credit_note") {
    const note = await prisma.clientInvoiceAdjustment.findFirst({ where: { id, ...own, kind: "CREDIT_NOTE", invoice: { status: { in: [...VISIBLE_INVOICE] } } }, select: { id: true } });
    if (!note) throw new DomainError(404, "not_found", "Credit note not found.");
    return note.id;
  }
  const fill = await prisma.clientFuelOrder.findFirst({ where: { id, ...own, status: { in: ["DISPENSED", "VOIDED"] } }, select: { id: true } });
  if (!fill) throw new DomainError(404, "not_found", "Receipt not found.");
  return fill.id;
}

/** The PDF of one of the signed-in client's own documents. Statements take a period (default: the last 30 days). */
export async function clientDocumentPdf(actor: ClientActor, kind: ClientDocumentKind, id: string, period: { from?: string; to?: string } = {}) {
  const ownId = await assertOwn(actor, kind, id);
  return documentPdf(documentRef(actor.tenantId, kind, ownId, period));
}
