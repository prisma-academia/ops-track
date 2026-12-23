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

export const metadata = { title: "Invoice" };

/** FIN-001: the invoice document; the browser's print gives the PDF. */
export default async function InvoicePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const actor = await requireTenantPage(PERMISSIONS.TENANT_CLIENTS_READ.key, "STATION");
  const [inv, tenant] = await Promise.all([
    prisma.clientInvoice.findFirst({
      where: { id, tenantId: actor.tenantId },
      include: { client: { select: { id: true, billingModel: true, companyName: true, firstName: true, lastName: true, email: true, address: true, rcNumber: true } }, lines: { orderBy: { dispensedAt: "asc" } }, allocations: { orderBy: { createdAt: "asc" } } },
    }),
    prisma.tenant.findUnique({ where: { id: actor.tenantId }, select: { name: true, companyEmail: true } }),
  ]);
  if (!inv) notFound();
  const balance = Math.round((Number(inv.totalAmount) - Number(inv.amountPaid)) * 100) / 100;
  const canWrite = hasPermission(actor, PERMISSIONS.TENANT_CLIENTS_WRITE.key);
  const payable = PAYABLE_INVOICE_STATUSES.includes(inv.status) && balance > 0;

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-4">
      {/* UX-010: server PDF with QR verification, and signed share links. */}
      {inv.status !== "DRAFT" ? <DocumentActions kind="invoice" id={inv.id} label="Download PDF" /> : null}
      {canWrite ? (
        <div className="flex flex-wrap items-center justify-between gap-2 print:hidden">
          <InvoiceActions id={inv.id} status={inv.status} isOwner={actor.isOwner} />
          {payable ? <RecordPayment clientId={inv.client.id} billingModel={inv.client.billingModel} invoice={{ id: inv.id, number: inv.invoiceNumber, balance }} /> : null}
        </div>
      ) : null}
      <article className="rounded-xl border border-border bg-card p-6 print:border-0 print:p-0">
        <header className="flex flex-wrap justify-between gap-4 border-b border-border pb-4">
          <div>
            <p className="text-lg font-semibold">{tenant?.name}</p>
            {tenant?.companyEmail ? <p className="text-sm text-muted-foreground">{tenant.companyEmail}</p> : null}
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
          <dt className="text-muted-foreground">Paid</dt><dd className="text-right tabular-nums">{formatMoney(inv.amountPaid.toString())}</dd>
          <dt className="font-semibold">Balance due</dt><dd className="text-right font-semibold tabular-nums">{formatMoney(balance)}</dd>
        </dl>
        {inv.allocations.length ? (
          <section className="mt-6 border-t border-border pt-4 text-sm">
            <h2 className="mb-2 text-xs font-medium text-muted-foreground">Payments</h2>
            <ul className="flex flex-col gap-1">
              {inv.allocations.map((a) => (
                <li key={a.id} className="flex justify-between gap-4"><span>{formatDate(a.createdAt)} · <Link href={`/admin/station/clients/invoices/receipts/${encodeURIComponent(a.reference)}`} className="hover:underline print:no-underline">{a.reference.startsWith("CREDIT-") ? "Wallet credit applied" : a.reference}</Link></span><span className="tabular-nums">{formatMoney(a.amount.toString())}</span></li>
              ))}
            </ul>
          </section>
        ) : null}
      </article>
    </div>
  );
}
