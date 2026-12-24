import Link from "next/link";
import { loadPortalPage } from "@/lib/client-portal/portal-context";
import { clientCreditNotes, clientStatement, clientTaxLines } from "@/lib/client-portal/statement";
import { clientCan } from "@/lib/auth/permissions";
import { formatDate, formatDateTime, formatMoney } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PortalShell } from "../_components/portal-shell";

export const metadata = { title: "Statement" };

/** COM-004 (`11` §4.5): the account statement, a paginated ledger with the balance after each line. */
export default async function ClientStatementPage({ searchParams }: { searchParams: Promise<{ page?: string; from?: string; to?: string }> }) {
  const sp = await searchParams;
  const { actor, client, tenant, timeZone, postpaid } = await loadPortalPage();
  const range = { from: sp.from || null, to: sp.to || null };
  const validRange = (!range.from || /^\d{4}-\d{2}-\d{2}$/.test(range.from)) && (!range.to || /^\d{4}-\d{2}-\d{2}$/.test(range.to));
  const shown = validRange ? range : {};
  // R2-1 / FIN-011: credit notes and tax lines in the same range as the ledger.
  const [st, credits, tax] = await Promise.all([
    clientStatement({ tenantId: actor.tenantId, clientId: actor.clientId, page: Number(sp.page) || 1, range: shown, timeZone }),
    clientCreditNotes({ tenantId: actor.tenantId, clientId: actor.clientId, range: shown, timeZone }),
    clientTaxLines({ tenantId: actor.tenantId, clientId: actor.clientId, range: shown }),
  ]);
  const q = (page: number) => {
    const p = new URLSearchParams();
    if (range.from) p.set("from", range.from);
    if (range.to) p.set("to", range.to);
    p.set("page", String(page));
    return `/statement?${p.toString()}`;
  };
  const exportQs = new URLSearchParams(Object.entries(range).filter((e): e is [string, string] => !!e[1]));
  const balanceLabel = postpaid ? "Owed now" : "Prepaid balance";
  const balance = postpaid ? Number(client.outstandingDebt) : Number(client.depositBalance);

  return (
    <PortalShell actor={actor} title={tenant.name} postpaid={postpaid}>
      <section className="grid gap-3 sm:grid-cols-3">
        <div className="rounded-xl border border-border bg-card p-4">
          <p className="text-xs text-muted-foreground">{balanceLabel}</p>
          <p className="mt-1 text-2xl font-semibold tabular-nums">{formatMoney(balance)}</p>
        </div>
        <div className="rounded-xl border border-border bg-card p-4">
          <p className="text-xs text-muted-foreground">Fuel in this view</p>
          <p className="mt-1 text-2xl font-semibold tabular-nums">{formatMoney(st.totals.fuel)}</p>
        </div>
        <div className="rounded-xl border border-border bg-card p-4">
          <p className="text-xs text-muted-foreground">Payments in this view</p>
          <p className="mt-1 text-2xl font-semibold tabular-nums">{formatMoney(st.totals.paymentsIn)}</p>
        </div>
      </section>

      <section className="rounded-xl border border-border bg-card">
        <header className="flex flex-wrap items-end justify-between gap-3 border-b border-border px-4 py-3">
          <div>
            <h2 className="text-sm font-semibold">Statement</h2>
            <p className="text-xs text-muted-foreground">Every movement on your account, newest first. Balance is {postpaid ? "what you owe" : "your prepaid money"} after each line.</p>
          </div>
          <form method="get" action="/statement" className="flex flex-wrap items-end gap-2">
            <label className="flex flex-col gap-1 text-xs text-muted-foreground">From<Input type="date" name="from" defaultValue={range.from ?? ""} className="h-8 w-40" /></label>
            <label className="flex flex-col gap-1 text-xs text-muted-foreground">To<Input type="date" name="to" defaultValue={range.to ?? ""} className="h-8 w-40" /></label>
            <Button type="submit" size="sm" variant="outline">Show</Button>
            {clientCan(actor, "billing") ? (
              <>
                <Button asChild size="sm" variant="outline"><a href={`/api/client/statement/export${exportQs.size ? `?${exportQs.toString()}` : ""}`}>Download CSV</a></Button>
                {/* COM-004: the statement as a server PDF (no dates: the last 30 days). */}
                <Button asChild size="sm" variant="outline"><a href={`/api/client/documents/statement/me${exportQs.size ? `?${exportQs.toString()}` : ""}`}>Download PDF</a></Button>
              </>
            ) : null}
          </form>
        </header>
        {!validRange ? <p className="px-4 py-2 text-xs text-destructive">Use full dates (YYYY-MM-DD). Showing everything instead.</p> : null}
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr><th className="px-4 py-2">When</th><th className="px-4 py-2">What</th><th className="px-4 py-2">Details</th><th className="px-4 py-2 text-right">Amount</th><th className="px-4 py-2 text-right">Balance after</th></tr>
            </thead>
            <tbody className="divide-y divide-border">
              {st.lines.length === 0 ? (
                <tr><td colSpan={5} className="px-4 py-8 text-center text-muted-foreground">Nothing on the account in this period.</td></tr>
              ) : (
                st.lines.map((l) => (
                  <tr key={l.id}>
                    <td className="whitespace-nowrap px-4 py-2">{formatDateTime(l.at, timeZone)}</td>
                    <td className="px-4 py-2 font-medium">{l.label}</td>
                    <td className="px-4 py-2 text-muted-foreground">{l.description ?? l.reference ?? "—"}</td>
                    <td className={`px-4 py-2 text-right tabular-nums ${l.direction === "in" ? "text-emerald-700 dark:text-emerald-400" : ""}`}>{l.direction === "in" ? "+" : "−"}{formatMoney(l.amount)}</td>
                    <td className="px-4 py-2 text-right tabular-nums">{formatMoney(l.balanceAfter)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        <footer className="flex items-center justify-between border-t border-border px-4 py-3 text-xs text-muted-foreground">
          <span>Page {st.page} of {st.pages} · {st.total} lines</span>
          <span className="flex gap-2">
            {st.page > 1 ? <Link className="underline" href={q(st.page - 1)}>Newer</Link> : null}
            {st.page < st.pages ? <Link className="underline" href={q(st.page + 1)}>Older</Link> : null}
          </span>
        </footer>
      </section>

      {credits.length ? (
        <section className="rounded-xl border border-border bg-card">
          <header className="border-b border-border px-4 py-3">
            <h2 className="text-sm font-semibold">Credit notes</h2>
            <p className="text-xs text-muted-foreground">Money {tenant.name} took off your invoices in this view. Nothing needs to be paid for them.</p>
          </header>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-muted-foreground">
                <tr><th className="px-4 py-2">Date</th><th className="px-4 py-2">Credit note</th><th className="px-4 py-2">Invoice</th><th className="px-4 py-2">Reason</th><th className="px-4 py-2 text-right">VAT</th><th className="px-4 py-2 text-right">Amount</th></tr>
              </thead>
              <tbody className="divide-y divide-border">
                {credits.map((c) => (
                  <tr key={c.id}>
                    <td className="whitespace-nowrap px-4 py-2">{formatDate(c.at, timeZone)}</td>
                    <td className="px-4 py-2 font-medium"><a className="underline-offset-2 hover:underline" href={`/api/client/documents/credit_note/${c.id}`}>{c.number}</a></td>
                    <td className="px-4 py-2"><Link className="underline-offset-2 hover:underline" href={`/invoices/${c.invoiceId}`}>{c.invoiceNumber}</Link></td>
                    <td className="px-4 py-2 text-muted-foreground">{c.reason}</td>
                    <td className="px-4 py-2 text-right tabular-nums">{formatMoney(c.vatAmount)}</td>
                    <td className="px-4 py-2 text-right tabular-nums">{formatMoney(c.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      <section className="rounded-xl border border-border bg-card">
        <header className="flex flex-wrap items-end justify-between gap-2 border-b border-border px-4 py-3">
          <div>
            <h2 className="text-sm font-semibold">Tax</h2>
            <p className="text-xs text-muted-foreground">VAT on your invoices, VAT taken off by credit notes, and WHT you withheld, by tax date{range.from || range.to ? " in this view" : ""}. Use these for your input VAT and WHT credit notes.</p>
          </div>
          <p className="text-sm">VAT <span className="font-semibold tabular-nums">{formatMoney(tax.totals.vat)}</span>{tax.totals.wht ? <> · WHT <span className="font-semibold tabular-nums">{formatMoney(tax.totals.wht)}</span></> : null}</p>
        </header>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr><th className="px-4 py-2">Tax date</th><th className="px-4 py-2">What</th><th className="px-4 py-2">Reference</th><th className="px-4 py-2 text-right">Base</th><th className="px-4 py-2 text-right">Tax</th></tr>
            </thead>
            <tbody className="divide-y divide-border">
              {tax.lines.length === 0 ? (
                <tr><td colSpan={5} className="px-4 py-6 text-center text-muted-foreground">No tax lines in this period. Fuel is zero-rated for VAT unless an invoice shows otherwise.</td></tr>
              ) : (
                tax.lines.map((t) => (
                  <tr key={t.id}>
                    <td className="whitespace-nowrap px-4 py-2">{formatDate(`${t.date}T12:00:00Z`, timeZone)}</td>
                    <td className="px-4 py-2 font-medium">{t.label}</td>
                    <td className="px-4 py-2 text-muted-foreground">{t.reference ?? "—"}</td>
                    <td className="px-4 py-2 text-right tabular-nums">{formatMoney(t.base)}</td>
                    <td className="px-4 py-2 text-right tabular-nums">{formatMoney(t.tax)}</td>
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
