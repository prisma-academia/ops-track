import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { logger } from "@/lib/logger";
import { sendEmail } from "@/lib/email/send";
import { notificationEmail } from "@/lib/email/templates";
import { documentPdf } from "@/lib/documents/service";
import { formatDate, formatMoney } from "@/lib/format";

/**
 * R2-1 (FIN-002): the credit note by e-mail, with its PDF attached (the same
 * server PDF and QR verification code as invoices, UX-010). Sent after the
 * owner raises a credit note (unless they untick it) and from "E-mail" next
 * to the credit note on the invoice page. Goes to the client's account
 * e-mail. Needs the tenant context bound (route or page).
 */
export type CreditNoteFacts = {
  number: string;
  invoiceNumber: string;
  amount: number;
  vatAmount: number;
  stillOwed: number;
  reason: string;
  raisedAt: Date;
};

/** The e-mail's text, one paragraph per line. Pure. */
export function creditNoteLines(f: CreditNoteFacts, businessName: string): string[] {
  const lines = [`${businessName} has raised credit note ${f.number} for ${formatMoney(f.amount)} on invoice ${f.invoiceNumber} (${formatDate(f.raisedAt)}).`];
  lines.push(`Reason: ${f.reason}`);
  if (f.vatAmount > 0) lines.push(`It includes ${formatMoney(f.vatAmount)} of VAT, which is credited too.`);
  lines.push(f.stillOwed > 0 ? `You now owe ${formatMoney(f.stillOwed)} on invoice ${f.invoiceNumber}.` : `Nothing more is owed on invoice ${f.invoiceNumber}.`);
  lines.push("The credit note is attached as a PDF. Its QR code lets anyone check it is genuine. Contact us if anything here looks wrong.");
  return lines;
}

/** Send one credit note to the client. Throws when it does not exist or the client has no e-mail. */
export async function sendCreditNoteEmail(tenantId: string, adjustmentId: string, invoiceId?: string) {
  const note = await prisma.clientInvoiceAdjustment.findFirst({
    where: { id: adjustmentId, tenantId, kind: "CREDIT_NOTE", ...(invoiceId ? { invoiceId } : {}) },
    select: {
      id: true, number: true, amount: true, vatAmount: true, reason: true, createdAt: true, invoiceId: true,
      invoice: { select: { invoiceNumber: true, totalAmount: true, amountPaid: true, status: true, client: { select: { email: true, companyName: true, firstName: true, lastName: true } } } },
    },
  });
  if (!note) throw new DomainError(404, "not_found", "Credit note not found.");
  const client = note.invoice.client;
  if (!client.email) throw new DomainError(409, "no_email", "This client has no e-mail address.");
  const tenant = await prisma.tenant.findFirst({ where: { id: tenantId }, select: { name: true } });
  const number = note.number ?? note.id;
  const facts: CreditNoteFacts = {
    number,
    invoiceNumber: note.invoice.invoiceNumber,
    amount: Number(note.amount),
    vatAmount: Number(note.vatAmount),
    stillOwed: note.invoice.status === "WRITTEN_OFF" ? 0 : Math.max(0, Math.round((Number(note.invoice.totalAmount) - Number(note.invoice.amountPaid)) * 100) / 100),
    reason: note.reason,
    raisedAt: note.createdAt,
  };
  const { pdf, filename } = await documentPdf({ kind: "credit_note", id: note.id, tenantId });
  const businessName = tenant?.name ?? "We";
  const title = `Credit note ${number}: ${formatMoney(facts.amount)}`;
  await sendEmail({
    to: client.email,
    subject: `${tenant?.name ?? "Your fuel account"}: ${title}`,
    html: notificationEmail({
      name: client.companyName || [client.firstName, client.lastName].filter(Boolean).join(" ") || null,
      title,
      body: creditNoteLines(facts, businessName).join("\n"),
      moduleLabel: "Billing",
      brand: tenant?.name ? { companyName: tenant.name } : null,
    }),
    attachments: [{ filename, content: pdf, contentType: "application/pdf" }],
  });
  return { creditNote: number, invoiceId: note.invoiceId, sentTo: client.email };
}

/** After a credit note is raised: e-mail it when the client has an address; never fail the credit note over it. */
export async function sendCreditNoteEmailQuietly(tenantId: string, adjustmentId: string) {
  try {
    return await sendCreditNoteEmail(tenantId, adjustmentId);
  } catch (err) {
    if (!(err instanceof DomainError && err.code === "no_email")) logger.error({ err, adjustmentId }, "credit_note_email_failed");
    return null;
  }
}
