import Link from "next/link";
import { prisma } from "@/lib/db/client";
import { requireTenantPage } from "@/lib/auth/page-guards";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { resolveActiveOrgId } from "@/lib/auth/org-scope";
import { monthRange, parsePnlScope, pnlJournalLines, profitAndLoss, profitAndLossByMonth, type PnlBlock, type PnlJournalLine, type PnlMonth, type PnlSection } from "@/lib/ledger/pnl";
import { getTenantPolicy } from "@/lib/tenant/policy";
import { businessDateOf } from "@/lib/shared/time";
import { formatMoney } from "@/lib/format";
import { PageHeader } from "@/components/shell";
import { cn } from "@/lib/utils";
import { EmptyState } from "@/components/ds";

export const metadata = { title: "Profit & Loss" };

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const SECTIONS: Record<PnlSection, string> = { revenue: "Revenue", costOfSales: "Cost of sales", operatingExpenses: "Expenses" };
const isSection = (v: string | undefined): v is PnlSection => !!v && v in SECTIONS;
const monthLabel = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString("en-NG", { month: "short", year: "numeric", timeZone: "UTC" });
const naira = (v: string) => formatMoney(v);
const tone = (v: string) => (v.startsWith("-") ? "text-destructive" : "");
const drillHref = (month: string, scope: string, section?: PnlSection) => `?month=${month}&lines=${encodeURIComponent(scope)}${section ? `&section=${section}` : ""}#journal-lines`;
/** FIN-006: CSV download of what the page shows. */
const exportHref = (q: Record<string, string | undefined>) => `/api/tenant/ledger/pnl/export?${new URLSearchParams(Object.entries(q).filter((e): e is [string, string] => !!e[1])).toString()}`;
function Download({ href, label = "Download CSV" }: { href: string; label?: string }) {
  return <a href={href} className="text-sm text-muted-foreground underline-offset-2 hover:underline">{label}</a>;
}

function Table({ caption, rows, label, month }: { caption: string; rows: Array<PnlBlock & { name: string; scope: string }>; label: string; month: string }) {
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
              <th scope="row" className="p-3 text-left font-medium">
                <Link href={drillHref(month, r.scope)} className="underline-offset-2 hover:underline">{r.name}</Link>
              </th>
              <td className="p-3 text-right tabular-nums"><Link href={drillHref(month, r.scope, "revenue")} className="hover:underline">{naira(r.revenue)}</Link></td>
              <td className="p-3 text-right tabular-nums"><Link href={drillHref(month, r.scope, "costOfSales")} className="hover:underline">{naira(r.costOfSales)}</Link></td>
              <td className={cn("p-3 text-right tabular-nums", tone(r.grossProfit))}>{naira(r.grossProfit)}</td>
              <td className="p-3 text-right tabular-nums">{r.grossMarginPct === null ? "—" : `${r.grossMarginPct}%`}</td>
              <td className="p-3 text-right tabular-nums"><Link href={drillHref(month, r.scope, "operatingExpenses")} className="hover:underline">{naira(r.operatingExpenses)}</Link></td>
              <td className={cn("p-3 text-right font-medium tabular-nums", tone(r.netProfit))}>{naira(r.netProfit)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** FIN-006: the same figures for the months before, with the change in net profit. */
function MonthlyComparison({ months, current, scopeName, download, compare }: { months: PnlMonth[]; current: string; scopeName: string | null; download: string; compare?: string }) {
  if (!months.some((m) => m.lines.length)) return null;
  return (
    <div className="overflow-x-auto rounded-xl border">
      <table className="w-full text-sm">
        <caption className="px-4 py-3 text-left font-medium">
          <span className="flex flex-wrap items-center justify-between gap-2">
            <span>Month by month{scopeName ? `: ${scopeName}` : ""}</span>
            <Download href={download} />
          </span>
        </caption>
        <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
          <tr>
            <th scope="col" className="p-3">Month</th>
            <th scope="col" className="p-3 text-right">Revenue</th>
            <th scope="col" className="p-3 text-right">Gross profit</th>
            <th scope="col" className="p-3 text-right">Margin</th>
            <th scope="col" className="p-3 text-right">Expenses</th>
            <th scope="col" className="p-3 text-right">Net profit</th>
            <th scope="col" className="p-3 text-right">Change</th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {[...months].reverse().map((m) => (
            <tr key={m.month} className={m.month === current ? "bg-muted/30" : undefined}>
              <th scope="row" className="p-3 text-left font-medium">
                <Link href={`?month=${m.month}${compare ? `&compare=${encodeURIComponent(compare)}` : ""}`} className="underline-offset-2 hover:underline">{monthLabel(m.month)}</Link>
              </th>
              <td className="p-3 text-right tabular-nums">{naira(m.revenue)}</td>
              <td className={cn("p-3 text-right tabular-nums", tone(m.grossProfit))}>{naira(m.grossProfit)}</td>
              <td className="p-3 text-right tabular-nums">{m.grossMarginPct === null ? "—" : `${m.grossMarginPct}%`}</td>
              <td className="p-3 text-right tabular-nums">{naira(m.operatingExpenses)}</td>
              <td className={cn("p-3 text-right font-medium tabular-nums", tone(m.netProfit))}>{naira(m.netProfit)}</td>
              <td className={cn("p-3 text-right tabular-nums", m.netChange ? tone(m.netChange) : "")}>
                {m.netChange === null ? "—" : `${m.netChange.startsWith("-") ? "" : "+"}${naira(m.netChange)}`}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** FIN-006 drill-down: the journal lines behind a figure. */
function JournalLines({ title, lines, truncated, month, download }: { title: string; lines: PnlJournalLine[]; truncated: boolean; month: string; download: string }) {
  return (
    <section id="journal-lines" aria-labelledby="journal-lines-title" className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="journal-lines-title" className="text-base font-semibold">{title}</h2>
        <span className="flex items-center gap-4">
          <Download href={download} />
          <Link href={`?month=${month}`} className="text-sm text-muted-foreground hover:underline">Close</Link>
        </span>
      </div>
      {lines.length ? (
        <div className="overflow-x-auto rounded-xl border">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="p-3">Date</th>
                <th scope="col" className="p-3">Journal</th>
                <th scope="col" className="p-3">Account</th>
                <th scope="col" className="p-3">Description</th>
                <th scope="col" className="p-3 text-right">Effect on profit</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {lines.map((l, i) => (
                <tr key={`${l.journalId}-${i}`}>
                  <td className="p-3 tabular-nums whitespace-nowrap">{l.businessDate}</td>
                  <td className="p-3 tabular-nums">#{l.journalNumber}{l.reversal ? <span className="ml-1 text-xs text-muted-foreground">(reversal)</span> : null}</td>
                  <td className="p-3">{l.accountCode} {l.accountName}</td>
                  <td className="p-3">{l.description}{l.memo ? <span className="block text-xs text-muted-foreground">{l.memo}</span> : null}</td>
                  <td className={cn("p-3 text-right tabular-nums", tone(l.effect))}>{naira(l.effect)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">No journal lines for this figure.</p>
      )}
      {truncated ? <p className="text-xs text-muted-foreground">Showing the newest {lines.length} lines. The CSV has up to 20,000.</p> : null}
    </section>
  );
}

/** FIN-006: P&L from the ledger by station, by trip and consolidated, for a month. */
export default async function ProfitAndLossPage({ searchParams }: { searchParams: Promise<{ month?: string; lines?: string; section?: string; compare?: string }> }) {
  const actor = await requireTenantPage(PERMISSIONS.TENANT_PROFIT_REPORTS_READ.key);
  const orgId = await resolveActiveOrgId(actor);
  const policy = await getTenantPolicy(actor.tenantId);
  const params = await searchParams;
  const month = params.month && MONTH.test(params.month) ? params.month : businessDateOf(new Date(), policy.timezone).slice(0, 7);
  const range = monthRange(month);
  const section = isSection(params.section) ? params.section : undefined;

  const stations = await prisma.station.findMany({ where: { tenantId: actor.tenantId, ...(orgId ? { organizationId: orgId } : {}) }, select: { id: true, name: true }, orderBy: { name: "asc" } });
  const stationIds = orgId ? stations.map((s) => s.id) : undefined;
  // FIN-006: the month-by-month comparison for one station.
  const compare = params.compare && stations.some((s) => s.id === params.compare) ? params.compare : undefined;
  // Within an organisation, drill only into its own stations (or all of them together).
  const drillScope = params.lines ? parsePnlScope(params.lines.slice(0, 80)) : null;
  const drillAllowed = !!drillScope && (!stationIds || drillScope === "all" || (typeof drillScope === "object" && "stationId" in drillScope && stationIds.includes(drillScope.stationId)));
  const [byStation, byTrip, all, months, drill] = await Promise.all([
    profitAndLoss({ tenantId: actor.tenantId, ...range, by: "station", stationIds }),
    actor.activeModules?.includes("FLEET") && !orgId ? profitAndLoss({ tenantId: actor.tenantId, ...range, by: "trip" }) : Promise.resolve(null),
    profitAndLoss({ tenantId: actor.tenantId, ...range, by: "none", stationIds }),
    profitAndLossByMonth({ tenantId: actor.tenantId, month, count: 6, stationIds: compare ? [compare] : stationIds }),
    drillScope && drillAllowed ? pnlJournalLines({ tenantId: actor.tenantId, ...range, scope: drillScope, section, stationIds }) : Promise.resolve(null),
  ]);
  const stationName = new Map(stations.map((s) => [s.id, s.name]));
  const tripIds = [...(byTrip?.blocks ?? []).map((b) => b.key), drillScope && typeof drillScope === "object" && "tripId" in drillScope ? drillScope.tripId : null].filter((k): k is string => !!k);
  const trips = tripIds.length ? await prisma.transport.findMany({ where: { tenantId: actor.tenantId, id: { in: tripIds } }, select: { id: true, destination: true, truck: { select: { name: true } } } }) : [];
  const tripName = new Map(trips.map((t) => [t.id, `${t.truck?.name ?? "Truck"} → ${t.destination}`]));
  const t = all.total;
  const drillTitle = !drillScope
    ? ""
    : `${section ? SECTIONS[section] : "Profit and loss"}: ${
        drillScope === "all" ? (orgId ? "organisation" : "consolidated")
        : drillScope === "none" ? "fleet and company-wide"
        : "stationId" in drillScope ? (stationName.get(drillScope.stationId) ?? "station")
        : (tripName.get(drillScope.tripId) ?? "trip")
      }, ${monthLabel(month)}`;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Profit & Loss" />
      <form className="flex flex-wrap items-end gap-3" method="get">
        <label className="flex flex-col gap-1 text-sm">
          <span className="text-muted-foreground">Month</span>
          <input type="month" name="month" defaultValue={month} className="h-9 rounded-md border bg-background px-3" />
        </label>
        {stations.length > 1 ? (
          <label className="flex flex-col gap-1 text-sm">
            <span className="text-muted-foreground">Month by month for</span>
            <select name="compare" defaultValue={compare ?? ""} className="h-9 rounded-md border bg-background px-3">
              <option value="">{orgId ? "The whole organisation" : "All stations and fleet"}</option>
              {stations.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </label>
        ) : null}
        <button type="submit" className="h-9 rounded-md border px-4 text-sm hover:bg-muted">Show</button>
        <span className="ml-auto self-center"><Download href={exportHref({ month, kind: "summary" })} label="Download this month (CSV)" /></span>
      </form>
      <p className="text-sm text-muted-foreground">
        From the books: approved station days, approved expenses, client payments and approved trip settlements. Deliveries to your own stations are stock transfers at landed cost, so they aren&apos;t counted as sales twice. Select a figure to see the journal lines behind it.
      </p>

      <section aria-labelledby="pnl-total" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <h2 id="pnl-total" className="sr-only">{orgId ? "Organisation" : "Consolidated"} totals</h2>
        {[
          { label: "Revenue", v: t.revenue, section: "revenue" as const },
          { label: "Gross profit", v: t.grossProfit, note: t.grossMarginPct === null ? null : `${t.grossMarginPct}% margin` },
          { label: "Expenses", v: t.operatingExpenses, section: "operatingExpenses" as const },
          { label: orgId ? "Net profit (organisation)" : "Net profit (consolidated)", v: t.netProfit },
        ].map((k) => (
          <div key={k.label} className="rounded-xl border bg-card p-4">
            <p className="text-xs text-muted-foreground">{k.label}</p>
            <p className={cn("mt-1 text-2xl font-semibold tabular-nums", tone(k.v))}>
              <Link href={drillHref(month, "all", k.section)} className="hover:underline">{naira(k.v)}</Link>
            </p>
            {k.note ? <p className="text-xs text-muted-foreground">{k.note}</p> : null}
          </div>
        ))}
      </section>

      {drill ? <JournalLines title={drillTitle} lines={drill.lines} truncated={drill.truncated} month={month} download={exportHref({ month, kind: "lines", scope: params.lines?.slice(0, 80), section })} /> : null}

      {byStation.blocks.length || byTrip?.blocks.length ? (
        <>
          <Table month={month} caption="By station" label="Station" rows={byStation.blocks.filter((b) => b.key).map((b) => ({ ...b, scope: b.key!, name: stationName.get(b.key!) ?? "Other station" }))} />
          <Table month={month} caption="By trip" label="Trip" rows={(byTrip?.blocks ?? []).filter((b) => b.key).map((b) => ({ ...b, scope: `trip:${b.key}`, name: tripName.get(b.key!) ?? "Trip" }))} />
          {orgId ? null : <Table month={month} caption="Not tied to a station (fleet, including the trips above, and company-wide)" label="Scope" rows={byStation.blocks.filter((b) => !b.key).map((b) => ({ ...b, scope: "none", name: "Fleet and company-wide" }))} />}
        </>
      ) : (
        <EmptyState title="Nothing in the books for this month yet" description="Station days post when they're approved; earlier days can be brought in with the ledger sync." />
      )}

      <MonthlyComparison months={months} current={month} compare={compare} scopeName={compare ? (stationName.get(compare) ?? "station") : null} download={exportHref({ month, kind: "months", station: compare })} />
    </div>
  );
}
