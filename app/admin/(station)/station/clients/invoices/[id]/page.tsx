import Link from "next/link";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/db/client";
import { requireTenantPage } from "@/lib/auth/page-guards";
import { hasPermission, PERMISSIONS } from "@/lib/auth/permissions";
import { formatDate, formatDecimal, formatMoney } from "@/lib/format";
import { InvoiceActions } from "../actions";
import { RecordPayment } from "../../[id]/record-payment";
import { PAYABLE_INVOICE_STATUSES } from "@/lib/commercial/client-payments";
import { INVOICE_STATUS_LABEL, clientName } from "../labels";
import { DocumentActions } from "@/components/documents/document-actions";
import QRCode from "qrcode";
import { getTaxProfile, loadRules, pickRule, taxOn } from "@/lib/tax/rules";
import { desiredPaymentStatus, eInvoiceFor, eInvoiceNotesFor } from "@/lib/tax/einvoice/service";
import { businessDateOf } from "@/lib/shared/time";
import { EInvoiceRetry } from "./e-invoice-retry";
import { paymentInstructions } from "@/lib/finance/pay-instructions";
import { CreditNoteActions } from "./credit-note-actions";

export const metadata = { title: "Invoice" };

/** FIN-001: the invoice document; the browser's print gives the PDF. */
export default async function InvoicePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const actor = await requireTenantPage(PERMISSIONS.TENANT_CLIENTS_READ.key, "STATION");
  const [inv, tenant] = await Promise.all([
    prisma.clientInvoice.findFirst({
      where: { id, tenantId: actor.tenantId },
      include: { client: { select: { id: true, billingModel: true, companyName: true, firstName: true, lastName: true, email: true, address: true, rcNumber: true } }, lines: { orderBy: { dispensedAt: "asc" } }, allocations: { orderBy: { createdAt: "asc" } }, adjustments: { orderBy: { createdAt: "asc" } } },
    }),
    prisma.tenant.findUnique({ where: { id: actor.tenantId }, select: { name: true, companyEmail: true } }),
  ]);
  if (!inv) notFound();
  // FIN-011: the business TIN, the NRS e-invoice (IRN and QR), and the WHT the client may withhold.
  // FIN-009: where to pay and which code to quote, printed on the invoice.
  const [taxProfile, eInvoice, whtRules, pay, eNotes] = await Promise.all([getTaxProfile(actor.tenantId), eInvoiceFor(actor.tenantId, inv.id), loadRules(actor.tenantId, "WHT", "SALES"), paymentInstructions(actor.tenantId, inv.client.id), eInvoiceNotesFor(actor.tenantId, inv.id)]);
  const whtRule = pickRule(whtRules, { kind: "WHT", appliesTo: "SALES", day: businessDateOf(new Date()) });
  const qrSvg = eInvoice?.qrData ? await QRCode.toString(eInvoice.qrData, { type: "svg", errorCorrectionLevel: "M", margin: 0, width: 112 }) : null;
  // FIN-011: NRS credit notes (credit notes raised on this invoice, or its cancellation) with their own IRN and QR.
  const noteQrs = await Promise.all(eNotes.map((n) => (n.qrData ? QRCode.toString(n.qrData, { type: "svg", errorCorrectionLevel: "M", margin: 0, width: 80 }) : Promise.resolve(null))));
  const wantPayment = desiredPaymentStatus({ status: inv.status, amountPaid: inv.amountPaid.toString(), creditedAmount: inv.creditedAmount.toString() });
  const paymentBehind = eInvoice?.status === "SUBMITTED" && !!wantPayment && eInvoice.paymentStatus !== "PAID" && (eInvoice.paymentStatus !== wantPayment.status || Number(eInvoice.paymentAmount ?? 0) < wantPayment.paid);
  const balance = inv.status === "WRITTEN_OFF" ? 0 : Math.round((Number(inv.totalAmount) - Number(inv.amountPaid)) * 100) / 100;
  // Q1: amountPaid counts payments and credit notes; show them apart.
  const credited = Number(inv.creditedAmount);
  const paidOnly = Math.round((Number(inv.amountPaid) - credited) * 100) / 100;
  const canWrite = hasPermission(actor, PERMISSIONS.TENANT_CLIENTS_WRITE.key);
  const payable = PAYABLE_INVOICE_STATUSES.includes(inv.status) && balance > 0;

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-4">
      {/* UX-010: server PDF with QR verification, and signed share links. */}
      {inv.status !== "DRAFT" ? <DocumentActions kind="invoice" id={inv.id} label="Download PDF" /> : null}
      {canWrite ? (
        <div className="flex flex-wrap items-center justify-between gap-2 print:hidden">
          <InvoiceActions id={inv.id} status={inv.status} isOwner={actor.isOwner} balance={balance} />
          {payable ? (
            <RecordPayment
              clientId={inv.client.id}
              billingModel={inv.client.billingModel}
              invoice={{ id: inv.id, number: inv.invoiceNumber, balance }}
              whtSuggestion={whtRule ? { ratePercent: Number(whtRule.ratePercent.toString()), amount: Math.min(balance, Number(taxOn(inv.subtotal.toString(), whtRule.ratePercent.toString()).toFixed(2))) } : null}
            />
          ) : null}
        </div>
      ) : null}
      <article className="rounded-xl border border-border bg-card p-6 print:border-0 print:p-0">
        <header className="flex flex-wrap justify-between gap-4 border-b border-border pb-4">
          <div>
            <p className="text-lg font-semibold">{tenant?.name}</p>
            {tenant?.companyEmail ? <p className="text-sm text-muted-foreground">{tenant.companyEmail}</p> : null}
            {taxProfile.tin ? <p className="text-sm text-muted-foreground">TIN {taxProfile.tin}{taxProfile.vatNumber ? ` · VAT ${taxProfile.vatNumber}` : ""}</p> : null}
          </div>
          <div className="text-right">
            <p className="text-lg font-semibold">{inv.status === "DRAFT" ? "Draft invoice" : `Invoice ${inv.invoiceNumber}`}</p>
            <p className="text-sm text-muted-foreground">{INVOICE_STATUS_LABEL[inv.status] ?? inv.status}</p>
            {inv.issuedAt ? <p className="text-sm">Issued {formatDate(inv.issuedAt)}</p> : null}
            {inv.dueAt ? <p className="text-sm">Due {formatDate(inv.dueAt)}</p> : null}
          </div>
        </header>
        <section className="grid gap-1 py-4 text-sm">
          <p className="text-xs text-muted-foreground">Bill to</p>
          <p className="font-medium">{clientName(inv.client)}</p>
          {inv.client.rcNumber ? <p>RC {inv.client.rcNumber}</p> : null}
          {inv.client.address ? <p>{inv.client.address}</p> : null}
          <p>{inv.client.email}</p>
          <p className="mt-2 text-muted-foreground">Period {formatDate(inv.periodStart)} – {formatDate(new Date(inv.periodEnd.getTime() - 1))}</p>
        </section>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-y border-border text-left text-xs text-muted-foreground">
              <tr><th className="py-2">Date</th><th className="py-2">Description</th><th className="py-2 text-right">Litres</th><th className="py-2 text-right">Price</th><th className="py-2 text-right">Amount</th></tr>
            </thead>
            <tbody className="divide-y divide-border">
              {inv.lines.map((l) => (
                <tr key={l.id}>
                  <td className="py-2 whitespace-nowrap">{formatDate(l.dispensedAt)}</td>
                  <td className="py-2">{l.description}</td>
                  <td className="py-2 text-right tabular-nums">{formatDecimal(l.liters.toString(), 2)}</td>
                  <td className="py-2 text-right tabular-nums">{formatMoney(l.pricePerLiter.toString())}</td>
                  <td className="py-2 text-right tabular-nums">{formatMoney(l.amount.toString())}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <dl className="ml-auto mt-4 grid w-full max-w-xs grid-cols-2 gap-1 text-sm">
          <dt className="text-muted-foreground">Subtotal</dt><dd className="text-right tabular-nums">{formatMoney(inv.subtotal.toString())}</dd>
          <dt className="text-muted-foreground">VAT</dt><dd className="text-right tabular-nums">{formatMoney(inv.vatAmount.toString())}</dd>
          <dt className="font-medium">Total</dt><dd className="text-right font-medium tabular-nums">{formatMoney(inv.totalAmount.toString())}</dd>
          <dt className="text-muted-foreground">Paid</dt><dd className="text-right tabular-nums">{formatMoney(paidOnly)}</dd>
          {credited > 0 ? <><dt className="text-muted-foreground">Credit notes</dt><dd className="text-right tabular-nums">{formatMoney(credited)}</dd></> : null}
          {Number(inv.writtenOffAmount) > 0 ? <><dt className="text-muted-foreground">Written off</dt><dd className="text-right tabular-nums">{formatMoney(inv.writtenOffAmount.toString())}</dd></> : null}
          <dt className="font-semibold">Balance due</dt><dd className="text-right font-semibold tabular-nums">{formatMoney(balance)}</dd>
        </dl>
        {inv.status !== "DRAFT" && inv.status !== "CANCELLED" && balance > 0 && (pay.accounts.length || pay.paymentCode) ? (
          <section className="mt-6 border-t border-border pt-4 text-sm">
            <h2 className="mb-2 text-xs font-medium text-muted-foreground">How to pay</h2>
            {pay.accounts.length ? (
              <ul className="flex flex-col gap-0.5">
                {pay.accounts.map((a) => <li key={`${a.bankName}-${a.accountNumber}`}>{a.bankName} · {a.accountName} · <span className="font-mono">{a.accountNumber}</span></li>)}
              </ul>
            ) : null}
            <p className="mt-2">
              Quote {pay.paymentCode ? <><span className="font-mono font-medium">{pay.paymentCode}</span> or </> : null}<span className="font-mono font-medium">{inv.invoiceNumber}</span> in the transfer narration so the payment is matched to your account.
            </p>
          </section>
        ) : null}
        {eInvoice || (taxProfile.eInvoiceEnabled && inv.status !== "DRAFT" && inv.status !== "CANCELLED") ? (
          <section className="mt-6 flex flex-wrap items-start justify-between gap-4 border-t border-border pt-4 text-sm">
            <div className="flex flex-col gap-1">
              <h2 className="text-xs font-medium text-muted-foreground">NRS e-invoice</h2>
              {eInvoice?.status === "SUBMITTED" && eInvoice.irn ? (
                <>
                  <p>IRN <span className="font-mono">{eInvoice.irn}</span></p>
                  {eInvoice.provider === "stub" ? <p className="text-xs text-amber-700 dark:text-amber-400 print:hidden">Test IRN from the stub transport: not sent to NRS.</p> : null}
                  {eInvoice.live ? <p className="text-xs text-muted-foreground">Signed by NRS{eInvoice.submittedAt ? ` on ${formatDate(eInvoice.submittedAt)}` : ""}. Scan the QR with the MBS 360 app to verify.</p> : null}
                  <p className="text-xs text-muted-foreground print:hidden">
                    Payment status at NRS: {eInvoice.paymentStatus ?? "PENDING"}{eInvoice.paymentSyncedAt ? ` (reported ${formatDate(eInvoice.paymentSyncedAt)})` : ""}
                    {eInvoice.paymentSyncError ? <span className="text-amber-700 dark:text-amber-400">. Last report failed: {eInvoice.paymentSyncError}</span> : null}
                  </p>
                  {canWrite && paymentBehind ? <EInvoiceRetry invoiceId={inv.id} action="sync_payment" /> : null}
                </>
              ) : (
                <p className="text-muted-foreground print:hidden">
                  {eInvoice?.status === "FAILED" ? `Not sent yet: ${eInvoice.lastError ?? "the provider failed"}.` : "Not sent yet."}
                  {eInvoice?.nextAttemptAt ? ` Next try ${formatDate(eInvoice.nextAttemptAt)}.` : ""}
                </p>
              )}
              {canWrite && eInvoice?.status !== "SUBMITTED" ? <EInvoiceRetry invoiceId={inv.id} /> : null}
            </div>
            {qrSvg ? <div className="size-28 shrink-0" aria-label="E-invoice QR code" dangerouslySetInnerHTML={{ __html: qrSvg }} /> : null}
            {eNotes.length ? (
              <div className="flex w-full flex-col gap-2 border-t border-border pt-3">
                <h3 className="text-xs font-medium text-muted-foreground">NRS credit notes</h3>
                <ul className="flex flex-col gap-3">
                  {eNotes.map((n, i) => {
                    const noteQr = noteQrs[i];
                    return (
                      <li key={n.id} className="flex flex-wrap items-start justify-between gap-3">
                        <div className="flex flex-col gap-0.5">
                          <p>{n.kind === "CANCELLATION" ? "Cancellation" : "Credit note"} {n.noteNumber} · {formatMoney(Number(n.amount))}</p>
                          {n.status === "SUBMITTED" && n.irn ? (
                            <p className="text-xs">IRN <span className="font-mono">{n.irn}</span>{n.live ? "" : " (test, not sent to NRS)"}</p>
                          ) : (
                            <p className="text-xs text-muted-foreground print:hidden">
                              {n.status === "FAILED" ? `Not sent yet: ${n.lastError ?? "the provider failed"}.` : "Not sent yet."}
                              {n.nextAttemptAt ? ` Next try ${formatDate(n.nextAttemptAt)}.` : ""}
                            </p>
                          )}
                          {canWrite && n.status !== "SUBMITTED" ? <EInvoiceRetry invoiceId={inv.id} action="submit_note" noteId={n.id} /> : null}
                        </div>
                        {noteQr ? <div className="size-20 shrink-0" aria-label={`QR code for ${n.noteNumber}`} dangerouslySetInnerHTML={{ __html: noteQr }} /> : null}
                      </li>
                    );
                  })}
                </ul>
              </div>
            ) : null}
          </section>
        ) : null}
        {inv.status === "CANCELLED" && inv.issuedAt && !inv.lines.length ? (
          <p className="mt-4 text-sm text-muted-foreground print:hidden">Cancelled after issue: its fills were freed and go on the client&apos;s next invoice.</p>
        ) : null}
        {inv.adjustments.length ? (
          <section className="mt-6 border-t border-border pt-4 text-sm">
            <h2 className="mb-2 text-xs font-medium text-muted-foreground">Credit notes and write-offs</h2>
            <ul className="flex flex-col gap-1">
              {inv.adjustments.map((a) => (
                <li key={a.id} className="flex justify-between gap-4">
                  <span>
                    {formatDate(a.createdAt)} · {a.kind === "CREDIT_NOTE" ? `Credit note ${a.number}` : "Written off"} · <span className="text-muted-foreground">{a.reason}</span>
                    {Number(a.vatAmount) > 0 ? <span className="text-xs text-muted-foreground"> (VAT {formatMoney(a.vatAmount.toString())}{a.vatReversed ? " taken off VAT output" : " still owed to NRS"})</span> : null}
                  </span>
                  <span className="flex items-center gap-2">
                    {/* R2-1: the credit note PDF and e-mailing it to the client. */}
                    {a.kind === "CREDIT_NOTE" ? <CreditNoteActions invoiceId={inv.id} noteId={a.id} number={a.number ?? "credit note"} email={inv.client.email || null} canWrite={canWrite} /> : null}
                    <span className="tabular-nums">{formatMoney(a.amount.toString())}</span>
                  </span>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        {inv.allocations.length ? (
          <section className="mt-6 border-t border-border pt-4 text-sm">
            <h2 className="mb-2 text-xs font-medium text-muted-foreground">Payments</h2>
            <ul className="flex flex-col gap-1">
              {inv.allocations.map((a) => (
                <li key={a.id} className="flex justify-between gap-4"><span>{formatDate(a.createdAt)} · <Link href={`/admin/finance/invoices/receipts/${encodeURIComponent(a.reference)}`} className="hover:underline print:no-underline">{a.reference.startsWith("CREDIT-") ? "Wallet credit applied" : a.reference}</Link></span><span className="tabular-nums">{formatMoney(a.amount.toString())}</span></li>
              ))}
            </ul>
          </section>
        ) : null}
      </article>
    </div>
  );
}
