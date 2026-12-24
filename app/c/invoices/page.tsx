import Link from "next/link";
import { loadPortalPage } from "@/lib/client-portal/portal-context";
import { clientInvoiceList } from "@/lib/client-portal/statement";
import { formatDate, formatMoney } from "@/lib/format";
import { Badge } from "@/components/ui/badge";
import { PortalShell } from "../_components/portal-shell";
import { INVOICE_LABEL } from "../_components/invoice-labels";

export const metadata = { title: "Invoices" };

/** COM-004 (US-12.1): a postpaid client's issued invoices; each opens its own page. R2-1: payments and credit notes in their own columns. */
export default async function ClientInvoicesPage() {
  const { actor, tenant, timeZone, postpaid } = await loadPortalPage();
  const invoices = await clientInvoiceList(actor.tenantId, actor.clientId);
  const owed = invoices.reduce((s, i) => s + i.owed, 0);
  return (
    <PortalShell actor={actor} title={tenant.name} postpaid={postpaid}>
      <section className="rounded-xl border border-border bg-card">
        <header className="flex flex-wrap items-end justify-between gap-2 border-b border-border px-4 py-3">
          <div>
            <h2 className="text-sm font-semibold">Invoices</h2>
            <p className="text-xs text-muted-foreground">Pay {tenant.name} by transfer or at the station and quote the invoice number. See Payments for the accounts.</p>
          </div>
          <p className="text-sm">Owed <span className="font-semibold tabular-nums">{formatMoney(owed)}</span></p>
        </header>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr><th className="px-4 py-2">Invoice</th><th className="px-4 py-2">Period</th><th className="px-4 py-2">Due</th><th className="px-4 py-2 text-right">Total</th><th className="px-4 py-2 text-right">Paid</th><th className="px-4 py-2 text-right">Credited</th><th className="px-4 py-2 text-right">Still owed</th><th className="px-4 py-2">Status</th></tr>
            </thead>
            <tbody className="divide-y divide-border">
              {invoices.length === 0 ? (
                <tr><td colSpan={8} className="px-4 py-8 text-center text-muted-foreground">No invoices yet. They appear here once {tenant.name} issues one.</td></tr>
              ) : (
                invoices.map((i) => (
                  <tr key={i.id}>
                    <td className="px-4 py-2 font-medium"><Link className="underline-offset-2 hover:underline" href={`/invoices/${i.id}`}>{i.invoiceNumber}</Link></td>
                    <td className="whitespace-nowrap px-4 py-2">{formatDate(i.periodStart, timeZone)} – {formatDate(new Date(i.periodEnd.getTime() - 1), timeZone)}</td>
                    <td className="whitespace-nowrap px-4 py-2">{i.dueAt ? formatDate(i.dueAt, timeZone) : "—"}</td>
                    <td className="px-4 py-2 text-right tabular-nums">{formatMoney(i.totalAmount)}</td>
                    <td className="px-4 py-2 text-right tabular-nums">{formatMoney(i.paid)}</td>
                    {/* R2-1: credit notes, shown apart from payments. */}
                    <td className="px-4 py-2 text-right tabular-nums">{i.creditedAmount > 0 ? formatMoney(i.creditedAmount) : "—"}</td>
                    <td className="px-4 py-2 text-right tabular-nums">{i.status === "WRITTEN_OFF" ? "—" : formatMoney(i.owed)}</td>
                    <td className="px-4 py-2"><Badge variant="outline" className={i.status === "OVERDUE" ? "border-destructive/40 text-destructive" : ""}>{INVOICE_LABEL[i.status] ?? i.status}</Badge></td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </PortalShell>
  );
}
