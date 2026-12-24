import Link from "next/link";
import { requireTransporterPage } from "@/lib/auth/transporter-guard";
import { portalStatement } from "@/lib/fleet/transporter-portal/portal";
import { tenantFormatter } from "@/lib/format/tenant";
import { Button } from "@/components/ui/button";
import { PartnerShell } from "../_components/partner-shell";

export const metadata = { title: "Statement" };

/** FLT-012 (US-10.2 in the portal): the month's opening balance, approved settlements, payments and closing balance. */
export default async function PartnerStatementPage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const { month } = await searchParams;
  const actor = await requireTransporterPage();
  const [r, f] = await Promise.all([portalStatement(actor, month), tenantFormatter(actor.tenantId)]);
  const st = r.statement;
  const balanceText = (n: number) => (n > 0 ? `${f.money(n)} owed to you` : n < 0 ? `${f.money(-n)} you owe` : "Settled up");
  const monthLabel = new Date(st.from).toLocaleDateString("en-NG", { month: "long", year: "numeric", timeZone: "UTC" });
  return (
    <PartnerShell actor={actor} title="Statement">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">{monthLabel}</h2>
          <p className="text-sm text-muted-foreground">Today: {balanceText(r.balanceToday)}</p>
        </div>
        <div className="flex gap-2">
          <Button asChild variant="outline" size="sm"><Link href={`/partner/statement?month=${r.prev}`}>Previous month</Link></Button>
          <Button asChild variant="outline" size="sm"><Link href={`/partner/statement?month=${r.next}`}>Next month</Link></Button>
          <Button asChild variant="outline" size="sm"><a href={`/api/partner/statement/export?month=${r.month}&format=pdf`} download>Download PDF</a></Button>
          <Button asChild variant="outline" size="sm"><a href={`/api/partner/statement/export?month=${r.month}&format=csv`} download>CSV</a></Button>
        </div>
      </div>
      <section className="rounded-xl border border-border bg-card p-4">
        <p className="text-xs text-muted-foreground">Approved trip settlements add to what you are owed; payments to you reduce it. Disputes the company accepted after approval show as adjustments.</p>
        <div className="mt-2 overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="border-b border-border text-left text-xs text-muted-foreground"><th className="py-2">Date</th><th className="py-2">Item</th><th className="py-2 text-right">Amount</th></tr></thead>
            <tbody>
              <tr><td className="py-1.5">{f.date(st.from)}</td><td className="py-1.5 font-medium">Opening balance</td><td className="py-1.5 text-right tabular-nums">{f.money(st.opening)}</td></tr>
              {st.entries.map((e, i) => (
                <tr key={i} className="border-t border-border">
                  <td className="py-1.5">{f.date(e.date)}</td>
                  <td className="py-1.5">{e.label}{e.lines?.deductions.length ? <span className="text-muted-foreground"> · {e.lines.deductions.length} deduction{e.lines.deductions.length === 1 ? "" : "s"}</span> : null}</td>
                  <td className="py-1.5 text-right tabular-nums">{f.money(e.amount)}</td>
                </tr>
              ))}
              <tr className="border-t border-border font-semibold"><td className="py-2" /><td className="py-2">Closing balance</td><td className="py-2 text-right tabular-nums">{f.money(st.closing)}</td></tr>
            </tbody>
          </table>
        </div>
        {st.entries.length === 0 ? <p className="pt-2 text-sm text-muted-foreground">No settlements or payments this month.</p> : null}
      </section>
    </PartnerShell>
  );
}
