import Link from "next/link";
import { prisma } from "@/lib/db/client";
import { requireTenantPage } from "@/lib/auth/page-guards";
import { hasPermission, PERMISSIONS } from "@/lib/auth/permissions";
import { formatDate, formatMoney } from "@/lib/format";
import { Badge } from "@/components/ui/badge";
import { DraftNowButton } from "./actions";
import { INVOICE_STATUS_LABEL, clientName } from "./labels";

export const metadata = { title: "Client invoices" };

/** FIN-001: postpaid invoices; drafts first so they get reviewed and issued. */
export default async function ClientInvoicesPage() {
  const actor = await requireTenantPage(PERMISSIONS.TENANT_CLIENTS_READ.key, "STATION");
  const invoices = await prisma.clientInvoice.findMany({
    where: { tenantId: actor.tenantId },
    include: { client: { select: { companyName: true, firstName: true, lastName: true } } },
    orderBy: { createdAt: "desc" },
    take: 500,
  });
  const order = ["DRAFT", "OVERDUE", "ISSUED", "UNPAID", "PART_PAID"];
  const rank = (s: string) => (order.includes(s) ? order.indexOf(s) : order.length);
  invoices.sort((a, b) => rank(a.status) - rank(b.status));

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
              <tr><th className="p-3">Invoice</th><th className="p-3">Client</th><th className="p-3">Period</th><th className="p-3 text-right">Total</th><th className="p-3">Due</th><th className="p-3">Status</th></tr>
            </thead>
            <tbody className="divide-y divide-border">
              {invoices.map((i) => (
                <tr key={i.id} className="hover:bg-muted/30">
                  <td className="p-3"><Link href={`/admin/station/clients/invoices/${i.id}`} className="font-medium hover:underline">{i.status === "DRAFT" ? "Draft" : i.invoiceNumber}</Link></td>
                  <td className="p-3">{clientName(i.client)}</td>
                  <td className="p-3 whitespace-nowrap">{formatDate(i.periodStart)} – {formatDate(new Date(i.periodEnd.getTime() - 1))}</td>
                  <td className="p-3 text-right tabular-nums">{formatMoney(i.totalAmount.toString())}</td>
                  <td className="p-3 whitespace-nowrap">{i.dueAt ? formatDate(i.dueAt) : "—"}</td>
                  <td className="p-3"><Badge variant="outline" className={i.status === "OVERDUE" ? "border-destructive/40 text-destructive" : ""}>{INVOICE_STATUS_LABEL[i.status] ?? i.status}</Badge></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
