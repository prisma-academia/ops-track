import { requireTenantPage } from "@/lib/auth/page-guards";
import { cutoverStatus, OPENING_CODES, proposeOpeningBalances } from "@/lib/ledger/cutover";
import { DEFAULT_CHART } from "@/lib/ledger/chart";
import { feeVarianceReport, feeVarianceStatus } from "@/lib/ledger/fee-variance";
import Link from "next/link";
import { getTenantPolicy } from "@/lib/tenant/policy";
import { addDays, businessDateOf, type BusinessDate } from "@/lib/shared/time";
import { formatDate } from "@/lib/format";
import { PageHeader } from "@/components/shell";
import { OpeningBalancesEditor } from "./editor";

export const metadata = { title: "Opening balances" };

/** DM-009: strike opening balances once, at a cut-over date; the books run from there. */
export default async function OpeningBalancesPage({ searchParams }: { searchParams: Promise<{ asOf?: string }> }) {
  const actor = await requireTenantPage();
  if (!actor.isOwner) {
    return (
      <div className="flex flex-col gap-6">
        <PageHeader title="Opening balances" />
        <p className="text-sm text-muted-foreground">Only the business owner can strike opening balances.</p>
      </div>
    );
  }
  const policy = await getTenantPolicy(actor.tenantId);
  const today = businessDateOf(new Date(), policy.timezone);
  // Default: the last day of last month.
  const defaultAsOf = addDays(`${today.slice(0, 7)}-01` as BusinessDate, -1);
  const params = await searchParams;
  const asOf = (params.asOf && /^\d{4}-\d{2}-\d{2}$/.test(params.asOf) && params.asOf <= today ? params.asOf : defaultAsOf) as BusinessDate;
  const status = await cutoverStatus(actor.tenantId);

  if (status.cutoverDate) {
    return (
      <div className="flex flex-col gap-6">
        <PageHeader title="Opening balances" />
        <div role="status" className="rounded-xl border bg-card p-5 text-sm">
          <p className="font-medium">The books start on {formatDate(status.cutoverDate)}.</p>
          <p className="mt-1 text-muted-foreground">
            Opening balances are posted{status.journal ? ` as journal #${status.journal.number}` : ""}. Events dated earlier don&apos;t post. To correct a balance, post an adjusting journal.
          </p>
        </div>
      </div>
    );
  }

  const variance = await feeVarianceReport(actor.tenantId, asOf);
  const signOff = await feeVarianceStatus(actor.tenantId, variance);
  const lines = (await proposeOpeningBalances(actor.tenantId, asOf)).map((l) => ({ ...l, amount: String(l.amount), litres: l.litres == null ? null : String(l.litres) }));
  const accounts = DEFAULT_CHART.filter((a) => OPENING_CODES.has(a.code)).map((a) => ({ code: a.code, name: a.name, type: a.type }));
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Opening balances" />
      <p className="max-w-3xl text-sm text-muted-foreground">
        Choose the date the books start from. We&apos;ve filled in what the app already knows: client balances and wallets, what suppliers and transporters are owed, cash at stations, stock in tanks at average landed cost, product on trucks in transit and product ordered but not yet lifted. Check every line against your records, enter bank balances from statements, then post. Anything that doesn&apos;t balance goes to opening balance equity. This is done once.
      </p>
      {signOff.required ? (
        <div role={signOff.current ? "status" : "alert"} className={`rounded-xl border p-4 text-sm ${signOff.current ? "bg-card" : "border-destructive/50 bg-destructive/5"}`}>
          {signOff.current ? (
            <p>The transporter fee variance report ({variance.rows.length} trip{variance.rows.length === 1 ? "" : "s"} differ) is signed off. <Link className="underline" href={`/admin/finance/fee-variance?asOf=${asOf}`}>View it</Link>.</p>
          ) : (
            <p><span className="font-medium">Sign-off needed first.</span> {variance.rows.length} trip{variance.rows.length === 1 ? "" : "s"} have a transporter fee that differs from today&apos;s formula or from what was paid. <Link className="underline" href={`/admin/finance/fee-variance?asOf=${asOf}`}>Review and sign off the variance report</Link> before posting.</p>
          )}
        </div>
      ) : null}
      <OpeningBalancesEditor key={asOf} asOf={asOf} today={today} initial={lines} accounts={accounts} />
    </div>
  );
}
