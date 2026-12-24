import Link from "next/link";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/db/client";
import { requireTenantPage } from "@/lib/auth/page-guards";
import { PERMISSIONS, hasPermission } from "@/lib/auth/permissions";
import { formatDate, formatMoney } from "@/lib/format";
import { PrintButton } from "./print-button";
import { EmailReceiptButton } from "./email-button";
import { clientName } from "../../labels";

export const metadata = { title: "Payment receipt" };

const LINE_LABEL: Record<string, string> = {
  DEPOSIT: "Added to wallet credit",
  INVOICE_PAYMENT: "Paid towards invoices",
  DEBT_SETTLEMENT: "Paid towards the balance owed",
  CREDIT_APPLIED: "Wallet credit applied to invoices",
};

function safeDecode(v: string) {
  try {
    return decodeURIComponent(v);
  } catch {
    return v;
  }
}

/** FIN-002: receipt for one recorded payment (or wallet credit applied), by its reference. Browser print gives the PDF. */
export default async function ReceiptPage({ params }: { params: Promise<{ reference: string }> }) {
  const { reference: raw } = await params;
  const reference = safeDecode(raw);
  const actor = await requireTenantPage(PERMISSIONS.TENANT_CLIENTS_READ.key, "STATION");
  const [rows, allocations, tenant] = await Promise.all([
    prisma.clientWalletLedger.findMany({
      where: { tenantId: actor.tenantId, reference, type: { in: ["DEPOSIT", "INVOICE_PAYMENT", "DEBT_SETTLEMENT", "CREDIT_APPLIED"] } },
      include: { client: { select: { id: true, companyName: true, firstName: true, lastName: true, email: true, address: true } } },
      orderBy: { createdAt: "asc" },
    }),
    prisma.clientInvoicePayment.findMany({
      where: { tenantId: actor.tenantId, reference },
      include: { invoice: { select: { id: true, invoiceNumber: true, totalAmount: true, amountPaid: true, status: true } } },
      orderBy: { createdAt: "asc" },
    }),
    prisma.tenant.findUnique({ where: { id: actor.tenantId }, select: { name: true, companyEmail: true } }),
  ]);
  if (!rows.length) notFound();
  const client = rows[0].client;
  const creditOnly = rows.every((r) => r.type === "CREDIT_APPLIED");
  const total = rows.reduce((sum, r) => sum + Number(r.amount), 0);
  const notes = [...new Set(rows.map((r) => r.description).filter((d): d is string => !!d))];

  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-4">
      <div className="flex flex-wrap justify-between gap-2 print:hidden">
        <Link href={`/admin/station/clients/${client.id}`} className="text-sm text-muted-foreground hover:underline">← {clientName(client)}</Link>
        <div className="flex gap-2">
          {!creditOnly && client.email && hasPermission(actor, PERMISSIONS.TENANT_CLIENTS_WRITE.key) ? <EmailReceiptButton reference={reference} email={client.email} /> : null}
          <PrintButton />
        </div>
      </div>
      <article className="rounded-xl border border-border bg-card p-6 print:border-0 print:p-0">
        <header className="flex flex-wrap justify-between gap-4 border-b border-border pb-4">
          <div>
            <p className="text-lg font-semibold">{tenant?.name}</p>
            {tenant?.companyEmail ? <p className="text-sm text-muted-foreground">{tenant.companyEmail}</p> : null}
          </div>
          <div className="text-right">
            <p className="text-lg font-semibold">{creditOnly ? "Credit applied" : "Payment receipt"}</p>
            <p className="text-sm text-muted-foreground break-all">{reference}</p>
            <p className="text-sm">{formatDate(rows[0].createdAt)}</p>
          </div>
        </header>
        <section className="grid gap-1 py-4 text-sm">
          <p className="text-xs text-muted-foreground">{creditOnly ? "Client" : "Received from"}</p>
          <p className="font-medium">{clientName(client)}</p>
          {client.address ? <p>{client.address}</p> : null}
          <p>{client.email}</p>
        </section>
        <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 border-t border-border pt-4 text-sm">
          {rows.map((r) => (
            <div key={r.id} className="contents">
              <dt className="text-muted-foreground">{LINE_LABEL[r.type] ?? r.type}</dt>
              <dd className="text-right tabular-nums">{formatMoney(r.amount.toString())}</dd>
            </div>
          ))}
          <dt className="font-semibold">{creditOnly ? "Total applied" : "Total received"}</dt>
          <dd className="text-right font-semibold tabular-nums">{formatMoney(total)}</dd>
        </dl>
        {allocations.length ? (
          <section className="mt-6 border-t border-border pt-4 text-sm">
            <h2 className="mb-2 text-xs font-medium text-muted-foreground">Invoices settled</h2>
            <table className="w-full">
              <thead className="text-left text-xs text-muted-foreground">
                <tr><th className="py-1">Invoice</th><th className="py-1 text-right">Applied</th><th className="py-1 text-right">Still owed</th></tr>
              </thead>
              <tbody className="divide-y divide-border">
                {allocations.map((a) => (
                  <tr key={a.id}>
                    <td className="py-1"><Link href={`/admin/finance/invoices/${a.invoice.id}`} className="hover:underline print:no-underline">{a.invoice.invoiceNumber}</Link></td>
                    <td className="py-1 text-right tabular-nums">{formatMoney(a.amount.toString())}</td>
                    <td className="py-1 text-right tabular-nums">{formatMoney(Math.max(0, Number(a.invoice.totalAmount) - Number(a.invoice.amountPaid)))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        ) : null}
        {notes.length ? (
          <section className="mt-6 border-t border-border pt-4 text-xs text-muted-foreground">
            {notes.map((n) => <p key={n}>{n}</p>)}
          </section>
        ) : null}
      </article>
    </div>
  );
}
