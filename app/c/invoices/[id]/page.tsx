import { notFound } from "next/navigation";
import { loadPortalPage } from "@/lib/client-portal/portal-context";
import { clientInvoiceDetail } from "@/lib/client-portal/statement";
import { formatDate, formatDateTime, formatLitres, formatMoney } from "@/lib/format";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { PortalShell } from "../../_components/portal-shell";
import { PrintButton } from "../../_components/print-button";
import { INVOICE_LABEL } from "../../_components/invoice-labels";
import QRCode from "qrcode";
import { getTaxProfile } from "@/lib/tax/rules";
import { eInvoiceFor } from "@/lib/tax/einvoice/service";

export const metadata = { title: "Invoice" };

/** COM-004 / FIN-001: one invoice with its fills and the payments put against it. Print is the PDF for now. */
export default async function ClientInvoicePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { actor, client, tenant, timeZone, postpaid } = await loadPortalPage();
  const inv = await clientInvoiceDetail(actor.tenantId, actor.clientId, id);
  if (!inv) notFound();
  // FIN-011 (US-16.2): the seller's TIN and the NRS IRN and QR when the invoice has them.
  const [taxProfile, eInvoice] = await Promise.all([getTaxProfile(actor.tenantId), eInvoiceFor(actor.tenantId, id)]);
  const irn = eInvoice?.status === "SUBMITTED" ? eInvoice.irn : null;
  const qrSvg = irn && eInvoice?.qrData ? await QRCode.toString(eInvoice.qrData, { type: "svg", errorCorrectionLevel: "M", margin: 0, width: 112 }) : null;
  return (
    <PortalShell actor={actor} title={tenant.name} postpaid={postpaid}>
      <article className="rounded-xl border border-border bg-card p-6 print:border-0 print:p-0">
        <header className="flex flex-wrap items-start justify-between gap-4 border-b border-border pb-4">
          <div>
            <p className="text-xs uppercase tracking-wide text-muted-foreground">Invoice</p>
            <h2 className="text-xl font-semibold">{inv.invoiceNumber}</h2>
            <p className="mt-1 text-sm text-muted-foreground">From {tenant.name} to {client.companyName ?? "your company"}</p>
            {taxProfile.tin ? <p className="text-sm text-muted-foreground">Seller TIN {taxProfile.tin}{taxProfile.vatNumber ? ` · VAT ${taxProfile.vatNumber}` : ""}</p> : null}
          </div>
          <div className="flex flex-col items-end gap-2 text-sm">
            <Badge variant="outline" className={inv.status === "OVERDUE" ? "border-destructive/40 text-destructive" : ""}>{INVOICE_LABEL[inv.status] ?? inv.status}</Badge>
            <span>Period {formatDate(inv.periodStart, timeZone)} – {formatDate(new Date(new Date(inv.periodEnd).getTime() - 1), timeZone)}</span>
            <span>Issued {inv.issuedAt ? formatDate(inv.issuedAt, timeZone) : "—"} · Due {inv.dueAt ? formatDate(inv.dueAt, timeZone) : "—"}</span>
            <div className="flex flex-wrap items-center gap-2 print:hidden">
              <PrintButton label="Print" />
              {/* COM-004: the server-made PDF with the QR verification code (UX-010). */}
              <Button asChild size="sm" variant="outline"><a href={`/api/client/documents/invoice/${inv.id}`}>Download PDF</a></Button>
            </div>
          </div>
        </header>
        <div className="overflow-x-auto py-4">
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr><th className="py-2 pr-4">Date</th><th className="py-2 pr-4">Fill</th><th className="py-2 pr-4 text-right">Litres</th><th className="py-2 pr-4 text-right">Price / L</th><th className="py-2 text-right">Amount</th></tr>
            </thead>
            <tbody className="divide-y divide-border">
              {inv.lines.map((l) => (
                <tr key={l.id}>
                  <td className="whitespace-nowrap py-2 pr-4">{formatDateTime(l.dispensedAt, timeZone)}</td>
                  <td className="py-2 pr-4">{l.description}</td>
                  <td className="py-2 pr-4 text-right tabular-nums">{formatLitres(l.liters)}</td>
                  <td className="py-2 pr-4 text-right tabular-nums">{formatMoney(l.pricePerLiter)}</td>
                  <td className="py-2 text-right tabular-nums">{formatMoney(l.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <dl className="ml-auto grid w-full max-w-xs grid-cols-2 gap-y-1 border-t border-border pt-4 text-sm">
          <dt className="text-muted-foreground">Subtotal</dt><dd className="text-right tabular-nums">{formatMoney(inv.subtotal)}</dd>
          <dt className="text-muted-foreground">VAT</dt><dd className="text-right tabular-nums">{formatMoney(inv.vatAmount)}</dd>
          <dt className="font-semibold">Total</dt><dd className="text-right font-semibold tabular-nums">{formatMoney(inv.totalAmount)}</dd>
          <dt className="text-muted-foreground">Paid</dt><dd className="text-right tabular-nums">{formatMoney(inv.paid)}</dd>
          {inv.credited > 0 ? <><dt className="text-muted-foreground">Credited</dt><dd className="text-right tabular-nums">{formatMoney(inv.credited)}</dd></> : null}
          <dt className="font-semibold">Still owed</dt><dd className="text-right font-semibold tabular-nums">{formatMoney(inv.owed)}</dd>
        </dl>
        {irn ? (
          <section className="mt-6 flex flex-wrap items-start justify-between gap-4 text-sm">
            <p>NRS IRN <span className="font-mono">{irn}</span></p>
            {qrSvg ? <div className="size-28 shrink-0" aria-label="E-invoice QR code" dangerouslySetInnerHTML={{ __html: qrSvg }} /> : null}
          </section>
        ) : null}
        {inv.creditNotes.length ? (
          <section className="mt-6">
            {/* R2-1 (FIN-002): credit notes on this invoice, each with its PDF. */}
            <h3 className="text-sm font-semibold">Credit notes on this invoice</h3>
            <ul className="mt-2 divide-y divide-border text-sm">
              {inv.creditNotes.map((c) => (
                <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <span>
                    {formatDate(c.at, timeZone)} · {c.number} · <span className="text-muted-foreground">{c.reason}</span>
                    {c.vatAmount > 0 ? <span className="text-xs text-muted-foreground"> (VAT {formatMoney(c.vatAmount)})</span> : null}
                  </span>
                  <span className="flex items-center gap-3">
                    <a className="text-xs underline-offset-2 hover:underline print:hidden" href={`/api/client/documents/credit_note/${c.id}`}>PDF</a>
                    <span className="tabular-nums">{formatMoney(c.amount)}</span>
                  </span>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        {inv.payments.length ? (
          <section className="mt-6">
            <h3 className="text-sm font-semibold">Payments on this invoice</h3>
            <ul className="mt-2 divide-y divide-border text-sm">
              {inv.payments.map((p) => (
                <li key={p.id} className="flex justify-between py-2"><span>{formatDateTime(p.at, timeZone)} · {p.reference}</span><span className="tabular-nums">{formatMoney(p.amount)}</span></li>
              ))}
            </ul>
          </section>
        ) : null}
        <p className="mt-6 text-xs text-muted-foreground">Pay by transfer or at the station and quote {inv.invoiceNumber}. {tenant.name} records the payment.</p>
      </article>
    </PortalShell>
  );
}
