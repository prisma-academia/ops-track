import Link from "next/link";
import { prisma } from "@/lib/db/client";
import { requireTenantPage } from "@/lib/auth/page-guards";
import { hasPermission, PERMISSIONS } from "@/lib/auth/permissions";
import { formatDate, formatMoney } from "@/lib/format";
import { Badge } from "@/components/ui/badge";
import { DraftNowButton } from "./actions";
import { INVOICE_STATUS_LABEL, clientName } from "./labels";

export const metadata = { title: "Client invoices" };

/** FIN-011: what the list shows for an invoice's NRS e-invoice submission. */
function eInvoiceCell(e: { status: string; irn: string | null; attempts: number } | null) {
  if (!e) return <span className="text-muted-foreground">—</span>;
  if (e.status === "SUBMITTED") {
    const test = e.irn?.startsWith("STUB-");
    return <Badge variant="outline" className={test ? "border-amber-500/40 text-amber-700 dark:text-amber-400" : "border-emerald-500/40 text-emerald-700 dark:text-emerald-400"} title={e.irn ?? undefined}>{test ? "Test IRN" : "IRN issued"}</Badge>;
  }
  if (e.status === "FAILED") return <Badge variant="outline" className="border-destructive/40 text-destructive">Failed ({e.attempts} tries)</Badge>;
  return <Badge variant="outline">Waiting to send</Badge>;
}

/** FIN-001: postpaid invoices; drafts first so they get reviewed and issued. */
export default async function ClientInvoicesPage() {
  const actor = await requireTenantPage(PERMISSIONS.TENANT_CLIENTS_READ.key, "STATION");
  const [invoices, taxProfile] = await Promise.all([
    prisma.clientInvoice.findMany({
      where: { tenantId: actor.tenantId },
      include: {
        client: { select: { companyName: true, firstName: true, lastName: true } },
        eInvoice: { select: { status: true, irn: true, attempts: true } },
      },
      orderBy: { createdAt: "desc" },
      take: 500,
    }),
    prisma.tenantTaxProfile.findUnique({ where: { tenantId: actor.tenantId }, select: { eInvoiceEnabled: true } }),
  ]);
  const order = ["DRAFT", "OVERDUE", "ISSUED", "UNPAID", "PART_PAID"];
  const rank = (s: string) => (order.includes(s) ? order.indexOf(s) : order.length);
  invoices.sort((a, b) => rank(a.status) - rank(b.status));
  // FIN-011: the e-invoice column shows once e-invoicing is on, or any invoice was ever sent.
  const showEInvoice = Boolean(taxProfile?.eInvoiceEnabled) || invoices.some((i) => i.eInvoice);
  const showVat = invoices.some((i) => Number(i.vatAmount) !== 0);
  // R2-1: credit notes in their own column once any invoice has one.
  const showCredited = invoices.some((i) => Number(i.creditedAmount) > 0);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">Client invoices</h1>
          <p className="text-sm text-muted-foreground">Drafted automatically for postpaid clients at the end of each billing cycle. Review, then issue.</p>
        </div>
        {hasPermission(actor, PERMISSIONS.TENANT_CLIENTS_WRITE.key) ? <DraftNowButton /> : null}
      </div>
      {invoices.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">No invoices yet. Postpaid clients get one when their first billing cycle ends.</p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-border">
          <table className="w-full text-sm">
            <thead className="bg-muted/40 text-left text-xs text-muted-foreground">
              <tr>
                <th className="p-3">Invoice</th><th className="p-3">Client</th><th className="p-3">Period</th>
                {showVat ? <th className="p-3 text-right">VAT</th> : null}
                <th className="p-3 text-right">Total</th>
                {showCredited ? <th className="p-3 text-right">Credited</th> : null}
                <th className="p-3">Due</th><th className="p-3">Status</th>
                {showEInvoice ? <th className="p-3">E-invoice</th> : null}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {invoices.map((i) => (
                <tr key={i.id} className="hover:bg-muted/30">
                  <td className="p-3"><Link href={`/admin/finance/invoices/${i.id}`} className="font-medium hover:underline">{i.status === "DRAFT" ? "Draft" : i.invoiceNumber}</Link></td>
                  <td className="p-3">{clientName(i.client)}</td>
                  <td className="p-3 whitespace-nowrap">{formatDate(i.periodStart)} – {formatDate(new Date(i.periodEnd.getTime() - 1))}</td>
                  {showVat ? <td className="p-3 text-right tabular-nums">{Number(i.vatAmount) ? formatMoney(i.vatAmount.toString()) : "—"}</td> : null}
                  <td className="p-3 text-right tabular-nums">{formatMoney(i.totalAmount.toString())}</td>
                  {showCredited ? <td className="p-3 text-right tabular-nums">{Number(i.creditedAmount) > 0 ? formatMoney(i.creditedAmount.toString()) : "—"}</td> : null}
                  <td className="p-3 whitespace-nowrap">{i.dueAt ? formatDate(i.dueAt) : "—"}</td>
                  <td className="p-3"><Badge variant="outline" className={i.status === "OVERDUE" ? "border-destructive/40 text-destructive" : ""}>{INVOICE_STATUS_LABEL[i.status] ?? i.status}</Badge></td>
                  {showEInvoice ? <td className="p-3">{eInvoiceCell(i.eInvoice)}</td> : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
