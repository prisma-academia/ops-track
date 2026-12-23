import { prisma } from "@/lib/db/client";
import { requireTenantPage } from "@/lib/auth/page-guards";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { resolveActiveOrgId } from "@/lib/auth/org-scope";
import { profitAndLoss, type PnlBlock } from "@/lib/ledger/pnl";
import { getTenantPolicy } from "@/lib/tenant/policy";
import { businessDateOf, type BusinessDate } from "@/lib/shared/time";
import { formatMoney } from "@/lib/format";
import { PageHeader } from "@/components/shell";
import { cn } from "@/lib/utils";

export const metadata = { title: "Profit & Loss" };

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
function monthRange(month: string) {
  const [y, m] = month.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${month}-01` as BusinessDate, to: `${month}-${String(last).padStart(2, "0")}` as BusinessDate };
}
const naira = (v: string) => formatMoney(v);
const tone = (v: string) => (v.startsWith("-") ? "text-destructive" : "");

function Table({ caption, rows, label }: { caption: string; rows: Array<PnlBlock & { name: string }>; label: string }) {
  if (!rows.length) return null;
  return (
    <div className="overflow-x-auto rounded-xl border">
      <table className="w-full text-sm">
        <caption className="px-4 py-3 text-left font-medium">{caption}</caption>
        <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
          <tr>
            <th scope="col" className="p-3">{label}</th>
            <th scope="col" className="p-3 text-right">Revenue</th>
            <th scope="col" className="p-3 text-right">Cost of sales</th>
            <th scope="col" className="p-3 text-right">Gross profit</th>
            <th scope="col" className="p-3 text-right">Margin</th>
            <th scope="col" className="p-3 text-right">Expenses</th>
            <th scope="col" className="p-3 text-right">Net profit</th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {rows.map((r) => (
            <tr key={r.key ?? "none"}>
              <th scope="row" className="p-3 text-left font-medium">{r.name}</th>
              <td className="p-3 text-right tabular-nums">{naira(r.revenue)}</td>
              <td className="p-3 text-right tabular-nums">{naira(r.costOfSales)}</td>
              <td className={cn("p-3 text-right tabular-nums", tone(r.grossProfit))}>{naira(r.grossProfit)}</td>
              <td className="p-3 text-right tabular-nums">{r.grossMarginPct === null ? "—" : `${r.grossMarginPct}%`}</td>
              <td className="p-3 text-right tabular-nums">{naira(r.operatingExpenses)}</td>
              <td className={cn("p-3 text-right font-medium tabular-nums", tone(r.netProfit))}>{naira(r.netProfit)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** FIN-006: P&L from the ledger by station, by trip and consolidated, for a month. */
export default async function ProfitAndLossPage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const actor = await requireTenantPage(PERMISSIONS.TENANT_PROFIT_REPORTS_READ.key);
  const orgId = await resolveActiveOrgId(actor);
  const policy = await getTenantPolicy(actor.tenantId);
  const params = await searchParams;
  const month = params.month && MONTH.test(params.month) ? params.month : businessDateOf(new Date(), policy.timezone).slice(0, 7);
  const range = monthRange(month);

  const stations = await prisma.station.findMany({ where: { tenantId: actor.tenantId, ...(orgId ? { organizationId: orgId } : {}) }, select: { id: true, name: true }, orderBy: { name: "asc" } });
  const stationIds = orgId ? stations.map((s) => s.id) : undefined;
  const [byStation, byTrip, all] = await Promise.all([
    profitAndLoss({ tenantId: actor.tenantId, ...range, by: "station", stationIds }),
    actor.activeModules?.includes("FLEET") && !orgId ? profitAndLoss({ tenantId: actor.tenantId, ...range, by: "trip" }) : Promise.resolve(null),
    profitAndLoss({ tenantId: actor.tenantId, ...range, by: "none", stationIds }),
  ]);
  const stationName = new Map(stations.map((s) => [s.id, s.name]));
  const tripIds = (byTrip?.blocks ?? []).map((b) => b.key).filter((k): k is string => !!k);
  const trips = tripIds.length ? await prisma.transport.findMany({ where: { tenantId: actor.tenantId, id: { in: tripIds } }, select: { id: true, destination: true, truck: { select: { name: true } } } }) : [];
  const tripName = new Map(trips.map((t) => [t.id, `${t.truck?.name ?? "Truck"} → ${t.destination}`]));
  const t = all.total;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Profit & Loss" />
      <form className="flex flex-wrap items-end gap-3" method="get">
        <label className="flex flex-col gap-1 text-sm">
          <span className="text-muted-foreground">Month</span>
          <input type="month" name="month" defaultValue={month} className="h-9 rounded-md border bg-background px-3" />
        </label>
        <button type="submit" className="h-9 rounded-md border px-4 text-sm hover:bg-muted">Show</button>
      </form>
      <p className="text-sm text-muted-foreground">
        From the books: approved station days, approved expenses, client payments and approved trip settlements. Deliveries to your own stations are stock transfers at landed cost, so they aren&apos;t counted as sales twice.
      </p>

      <section aria-labelledby="pnl-total" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <h2 id="pnl-total" className="sr-only">{orgId ? "Organisation" : "Consolidated"} totals</h2>
        {[
          { label: "Revenue", v: t.revenue },
          { label: "Gross profit", v: t.grossProfit, note: t.grossMarginPct === null ? null : `${t.grossMarginPct}% margin` },
          { label: "Expenses", v: t.operatingExpenses },
          { label: orgId ? "Net profit (organisation)" : "Net profit (consolidated)", v: t.netProfit },
        ].map((k) => (
          <div key={k.label} className="rounded-xl border bg-card p-4">
            <p className="text-xs text-muted-foreground">{k.label}</p>
            <p className={cn("mt-1 text-2xl font-semibold tabular-nums", tone(k.v))}>{naira(k.v)}</p>
            {k.note ? <p className="text-xs text-muted-foreground">{k.note}</p> : null}
          </div>
        ))}
      </section>

      {byStation.blocks.length || byTrip?.blocks.length ? (
        <>
          <Table caption="By station" label="Station" rows={byStation.blocks.filter((b) => b.key).map((b) => ({ ...b, name: stationName.get(b.key!) ?? "Other station" }))} />
          <Table caption="By trip" label="Trip" rows={(byTrip?.blocks ?? []).filter((b) => b.key).map((b) => ({ ...b, name: tripName.get(b.key!) ?? "Trip" }))} />
          <Table caption="Not tied to a station (fleet, including the trips above, and company-wide)" label="Scope" rows={byStation.blocks.filter((b) => !b.key).map((b) => ({ ...b, name: "Fleet and company-wide" }))} />
        </>
      ) : (
        <div className="rounded-xl border border-dashed p-8 text-center text-sm text-muted-foreground">
          Nothing is in the books for this month yet. Station days post when they&apos;re approved; earlier days can be brought in with the ledger sync.
        </div>
      )}
    </div>
  );
}
