import { requireTenantPage } from "@/lib/auth/page-guards";
import { cutoverStatus, OPENING_CODES, proposeOpeningBalances } from "@/lib/ledger/cutover";
import { DEFAULT_CHART } from "@/lib/ledger/chart";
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

  const lines = (await proposeOpeningBalances(actor.tenantId, asOf)).map((l) => ({ ...l, amount: String(l.amount), litres: l.litres == null ? null : String(l.litres) }));
  const accounts = DEFAULT_CHART.filter((a) => OPENING_CODES.has(a.code)).map((a) => ({ code: a.code, name: a.name, type: a.type }));
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Opening balances" />
      <p className="max-w-3xl text-sm text-muted-foreground">
        Choose the date the books start from. We&apos;ve filled in what the app already knows: client balances and wallets, what transporters are owed, cash at stations and stock in tanks at average landed cost. Check every line against your records, enter bank balances from statements, then post. Anything that doesn&apos;t balance goes to opening balance equity. This is done once.
      </p>
      <OpeningBalancesEditor key={asOf} asOf={asOf} today={today} initial={lines} accounts={accounts} />
    </div>
  );
}
