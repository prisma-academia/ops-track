import Link from "next/link";
import { prisma } from "@/lib/db/client";
import { formatDate, formatMoney } from "@/lib/format";
import { Badge } from "@/components/ui/badge";

const LABEL: Record<string, string> = { ISSUED: "Issued", UNPAID: "Issued", PART_PAID: "Part paid", OVERDUE: "Overdue", PAID: "Paid", WRITTEN_OFF: "Written off" };

/**
 * FIN-001 (US-12.1): a postpaid client's issued invoices in the portal.
 * Drafts and cancelled invoices are the station's business and stay hidden.
 * D-06: the portal takes no payments; the client pays the station and
 * quotes the invoice number, and staff record it.
 */
export async function ClientInvoices({ tenantId, clientId, tenantName }: { tenantId: string; clientId: string; tenantName: string }) {
  const invoices = await prisma.clientInvoice.findMany({
    where: { tenantId, clientId, status: { in: ["ISSUED", "UNPAID", "PART_PAID", "OVERDUE", "PAID", "WRITTEN_OFF"] } },
    select: { id: true, invoiceNumber: true, issuedAt: true, dueAt: true, periodStart: true, periodEnd: true, totalAmount: true, amountPaid: true, status: true },
    orderBy: { issuedAt: "desc" },
    take: 24,
  });
  if (!invoices.length) return null;
  const owed = invoices
    .filter((i) => ["ISSUED", "UNPAID", "PART_PAID", "OVERDUE"].includes(i.status))
    .reduce((s, i) => s + Number(i.totalAmount) - Number(i.amountPaid), 0);

  return (
    <section className="rounded-xl border border-border bg-card">
      <header className="flex flex-wrap items-end justify-between gap-2 border-b border-border px-4 py-3">
        <div>
          <h2 className="text-sm font-semibold">Invoices</h2>
          <p className="text-xs text-muted-foreground">Pay {tenantName} by transfer or at the station and quote the invoice number; they record the payment.</p>
        </div>
        <p className="text-sm">Owed <span className="font-semibold tabular-nums">{formatMoney(owed)}</span></p>
      </header>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-muted-foreground">
            <tr><th className="px-4 py-2">Invoice</th><th className="px-4 py-2">Period</th><th className="px-4 py-2">Due</th><th className="px-4 py-2 text-right">Total</th><th className="px-4 py-2 text-right">Still owed</th><th className="px-4 py-2">Status</th></tr>
          </thead>
          <tbody className="divide-y divide-border">
            {invoices.map((i) => {
              const left = Math.max(0, Number(i.totalAmount) - Number(i.amountPaid));
              return (
                <tr key={i.id}>
                  <td className="px-4 py-2 font-medium"><Link className="underline-offset-2 hover:underline" href={`/invoices/${i.id}`}>{i.invoiceNumber}</Link></td>
                  <td className="px-4 py-2 whitespace-nowrap">{formatDate(i.periodStart)} – {formatDate(new Date(i.periodEnd.getTime() - 1))}</td>
                  <td className="px-4 py-2 whitespace-nowrap">{i.dueAt ? formatDate(i.dueAt) : "—"}</td>
                  <td className="px-4 py-2 text-right tabular-nums">{formatMoney(i.totalAmount.toString())}</td>
                  <td className="px-4 py-2 text-right tabular-nums">{i.status === "WRITTEN_OFF" ? "—" : formatMoney(left)}</td>
                  <td className="px-4 py-2"><Badge variant="outline" className={i.status === "OVERDUE" ? "border-destructive/40 text-destructive" : ""}>{LABEL[i.status] ?? i.status}</Badge></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
