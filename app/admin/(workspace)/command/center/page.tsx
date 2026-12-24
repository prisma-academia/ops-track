import Link from "next/link";
import { redirect } from "next/navigation";
import { requireTenantPage } from "@/lib/auth/page-guards";
import { hasPermission, PERMISSIONS } from "@/lib/auth/permissions";
import { resolveActiveOrgId } from "@/lib/auth/org-scope";
import { canReadBrief, latestBrief } from "@/lib/ai/tenant-api";
import { commandOverview, type Kpi } from "@/lib/command/overview";
import { loadWorkspaceAccess } from "@/lib/workspace/nav-server";
import { formatDate, formatDecimal, formatMoney } from "@/lib/format";
import { SEVERITY_LABEL } from "@/lib/exceptions/rules";
import { MorningBriefCard } from "@/components/ai/morning-brief-card";
import { Sparkline } from "@/components/command/sparkline";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { LiveRefresh } from "@/components/notifications/live-refresh";

export const metadata = { title: "Command Center" };

const MONEY_KEYS = ["margin", "cash", "receivables", "payables"];

const TONE: Record<Kpi["tone"], { ring: string; label: string | null }> = {
  good: { ring: "border-emerald-500/30", label: "On track" },
  warning: { ring: "border-amber-500/40", label: "Check" },
  critical: { ring: "border-destructive/50", label: "Act now" },
  neutral: { ring: "border-border", label: null },
};
const TONE_TEXT: Record<Kpi["tone"], string> = {
  good: "text-emerald-700 dark:text-emerald-300",
  warning: "text-amber-700 dark:text-amber-300",
  critical: "text-destructive",
  neutral: "text-muted-foreground",
};

function show(k: Kpi) {
  if (k.unit === "naira") return formatMoney(k.value, { compact: Math.abs(k.value) >= 1_000_000 });
  if (k.unit === "litres") return `${formatDecimal(k.value, 0)} L`;
  if (k.unit === "percent") return `${formatDecimal(k.value, 2)}%`;
  return k.key === "reporting" && k.baseline !== null ? `${k.value} of ${k.baseline}` : String(k.value);
}

function delta(k: Kpi) {
  if (k.unit === "count" || k.baseline === null || k.baseline === 0) return null;
  const pct = ((k.value - k.baseline) / k.baseline) * 100;
  return `${pct >= 0 ? "+" : "−"}${Math.abs(pct).toFixed(0)}% vs 7-day average`;
}

function Tile({ href, label, value, note, className }: { href: string; label: string; value: string | number; note?: string | null; className?: string }) {
  return (
    <Link href={href} className={cn("rounded-xl border bg-card p-4 transition-colors hover:bg-muted/40 focus-visible:outline-2 focus-visible:outline-ring", className)}>
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-1 text-2xl font-semibold tabular-nums">{value}</p>
      {note ? <p className="mt-1 text-xs text-muted-foreground">{note}</p> : null}
    </Link>
  );
}

/**
 * CMD-001: portfolio state in one glance. Mobile-first stack (`11` §4.4):
 * brief → KPIs (with sparklines) → exceptions → approvals → trips. Every
 * figure opens its records. Fleet-only tenants get the fleet half.
 */
export default async function CommandCenterPage() {
  const actor = await requireTenantPage();
  const access = await loadWorkspaceAccess(actor);
  const fleetReader = access.hasFleet && (actor.isOwner || access.fleetPermissions.has(PERMISSIONS.TENANT_FLEET_TRANSPORTS_READ.key) || access.fleetPermissions.has(PERMISSIONS.TENANT_FLEET_REPORTS_READ.key));
  const stationReader = access.hasStation && (actor.isOwner || hasPermission(actor, PERMISSIONS.TENANT_STATION_DAY_APPROVE.key));
  if (!stationReader && !fleetReader) redirect("/admin/command/today");
  const showBrief = canReadBrief(actor);
  const [o, brief] = await Promise.all([
    commandOverview({ tenantId: actor.tenantId, userId: actor.userId, orgId: await resolveActiveOrgId(actor), modules: actor.activeModules ?? [], hasStation: stationReader, hasFleet: fleetReader }),
    showBrief ? latestBrief(actor.tenantId) : Promise.resolve(null),
  ]);
  const when = formatDate(`${o.yesterday}T12:00:00Z`);
  const stationKpis = o.kpis.filter((k) => !MONEY_KEYS.includes(k.key));
  const moneyKpis = o.kpis.filter((k) => MONEY_KEYS.includes(k.key));

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-5">
      {/* NOT-006 follow-up: refresh when a station day moves on. */}
      <LiveRefresh kinds={["station_day"]} />
      <div>
        <h1 className="text-xl font-semibold">Command Center</h1>
        <p className="text-sm text-muted-foreground">Yesterday ({when}) across your {o.hasStation ? "stations" : "fleet"}. Every figure opens its records.</p>
      </div>

      {showBrief ? <MorningBriefCard initial={brief} canRebuild={actor.isOwner} /> : null}

      {o.hasStation ? (
        <section aria-labelledby="kpi-h" className="flex flex-col gap-2">
          <h2 id="kpi-h" className="text-sm font-medium text-muted-foreground">Yesterday at the stations</h2>
          {!o.stationHasData ? (
            <p className="rounded-xl border border-dashed border-border p-6 text-sm text-muted-foreground">
              No station day was submitted for yesterday yet. Figures appear here as soon as one is.
            </p>
          ) : (
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
              {stationKpis.map((k) => (
                <Link key={k.key} href={k.href} className={cn("flex flex-col rounded-xl border bg-card p-4 transition-colors hover:bg-muted/40 focus-visible:outline-2 focus-visible:outline-ring", TONE[k.tone].ring)}>
                  <p className="text-xs text-muted-foreground">{k.label}</p>
                  <p className="mt-1 text-2xl font-semibold tabular-nums">{show(k)}</p>
                  <p className={cn("mt-1 text-xs", TONE_TEXT[k.tone])}>{k.note ?? TONE[k.tone].label ?? delta(k) ?? "\u00a0"}</p>
                  {k.series ? <Sparkline values={k.series} className={cn("mt-2 h-6 w-full", TONE_TEXT[k.tone])} /> : null}
                </Link>
              ))}
            </div>
          )}
        </section>
      ) : null}

      {moneyKpis.length ? (
        <section aria-labelledby="money-h" className="flex flex-col gap-2">
          <h2 id="money-h" className="text-sm font-medium text-muted-foreground">Money</h2>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {moneyKpis.map((k) => (
              <Link key={k.key} href={k.href} className={cn("rounded-xl border bg-card p-4 transition-colors hover:bg-muted/40 focus-visible:outline-2 focus-visible:outline-ring", TONE[k.tone].ring)}>
                <p className="text-xs text-muted-foreground">{k.label}</p>
                <p className="mt-1 text-2xl font-semibold tabular-nums">{show(k)}</p>
                <p className={cn("mt-1 text-xs", TONE_TEXT[k.tone])}>{k.note ?? "\u00a0"}</p>
                {k.series ? <Sparkline values={k.series} className={cn("mt-2 h-6 w-full", TONE_TEXT[k.tone])} /> : null}
              </Link>
            ))}
          </div>
        </section>
      ) : null}

      {o.exceptions ? (
        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-2">
            <CardTitle className="text-base">Exceptions</CardTitle>
            <Link href="/admin/command/exceptions" className="text-sm text-primary hover:underline">Open inbox</Link>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <div className="flex flex-wrap gap-4 text-sm">
              <Link href="/admin/command/exceptions" className="hover:underline"><span className="font-semibold tabular-nums">{o.exceptions.counts.total}</span> open</Link>
              <Link href="/admin/command/exceptions" className={cn("hover:underline", o.exceptions.counts.overdue ? "text-destructive" : "")}>
                <span className="font-semibold tabular-nums">{o.exceptions.counts.overdue}</span> overdue
              </Link>
              <Link href="/admin/command/exceptions" className="hover:underline"><span className="font-semibold tabular-nums">{o.exceptions.counts.awaitingVerification}</span> to verify</Link>
            </div>
            {o.exceptions.top.length ? (
              <ul className="flex flex-col divide-y divide-border">
                {o.exceptions.top.map((x) => (
                  <li key={x.id} className="flex items-center justify-between gap-3 py-2">
                    <Link href={`/admin/station/tickets/${x.id}`} className="min-w-0 truncate text-sm hover:underline">{x.title}</Link>
                    <div className="flex shrink-0 items-center gap-2">
                      {x.overdue ? <Badge variant="outline" className="border-destructive/40 text-destructive">Overdue</Badge> : null}
                      <Badge variant="outline">{SEVERITY_LABEL[x.severity]}</Badge>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground">Nothing open.</p>
            )}
          </CardContent>
        </Card>
      ) : null}

      {o.league.length > 1 ? (
        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-2">
            <CardTitle className="text-base">Stations yesterday</CardTitle>
            <Link href="/admin/command/approvals" className="text-sm text-primary hover:underline">Station days</Link>
          </CardHeader>
          <CardContent>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <caption className="sr-only">Each station yesterday: whether it reported, litres, sales and stock variance. Stations needing attention first.</caption>
                <thead className="text-left text-xs text-muted-foreground">
                  <tr><th scope="col" className="py-1.5 pr-3 font-medium">Station</th><th scope="col" className="py-1.5 pr-3 text-right font-medium">Litres</th><th scope="col" className="py-1.5 pr-3 text-right font-medium">Sales</th><th scope="col" className="py-1.5 text-right font-medium">Variance</th></tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {o.league.map((s) => (
                    <tr key={s.stationId}>
                      <th scope="row" className="py-2 pr-3 text-left font-normal">
                        {s.name}
                        {!s.reported ? <Badge variant="outline" className="ml-2 border-amber-500/40 text-amber-700 dark:text-amber-300">Not reported</Badge> : null}
                      </th>
                      <td className="py-2 pr-3 text-right tabular-nums">{s.reported ? `${formatDecimal(s.litres, 0)} L` : "—"}</td>
                      <td className="py-2 pr-3 text-right tabular-nums">{s.reported ? formatMoney(s.sales, { compact: s.sales >= 1_000_000 }) : "—"}</td>
                      <td className={cn("py-2 text-right tabular-nums", s.varianceOver ? "text-amber-700 dark:text-amber-300" : "")}>
                        {s.variancePct === null ? "—" : `${formatDecimal(s.variancePct, 2)}%`}{s.varianceOver ? " ⚠" : ""}
                        {s.varianceOver ? <span className="sr-only"> beyond tolerance</span> : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      ) : null}

      <section aria-labelledby="approvals-h" className="flex flex-col gap-2">
        <h2 id="approvals-h" className="text-sm font-medium text-muted-foreground">Waiting for approval</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          {o.hasStation ? <Tile href="/admin/command/approvals" label="Station days awaiting review" value={o.approvals.stationDays} /> : null}
          {o.trips ? <Tile href="/admin/fleet/transports" label="Trip settlements to approve" value={o.approvals.settlements} /> : null}
        </div>
      </section>

      {o.trips ? (
        <section aria-labelledby="trips-h" className="flex flex-col gap-2">
          <h2 id="trips-h" className="text-sm font-medium text-muted-foreground">Trips</h2>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Tile href="/admin/fleet/dispatch" label="Trucks in transit" value={o.trips.inTransit} />
            <Tile href="/admin/fleet/transports" label="Delivered yesterday" value={o.trips.completedYesterday} note={o.trips.completedYesterday ? `${formatDecimal(o.trips.litresDeliveredYesterday, 0)} L delivered` : null} />
            <Tile href="/admin/command/exceptions" label="Open trip incidents" value={o.trips.openIncidents} className={o.trips.openIncidents ? "border-destructive/50" : undefined} />
            <Tile
              href="/admin/command/exceptions"
              label="Documents expiring"
              value={o.trips.documents.expired + o.trips.documents.expiring}
              note={o.trips.documents.expired ? `${o.trips.documents.expired} already expired: dispatch blocked` : "Within the next 7 days"}
              className={o.trips.documents.expired ? "border-destructive/50" : o.trips.documents.expiring ? "border-amber-500/40" : undefined}
            />
          </div>
          {o.trips.top.length ? (
            <ul className="flex flex-col divide-y divide-border rounded-xl border border-border">
              {o.trips.top.map((x) => (
                <li key={x.id} className="flex items-center justify-between gap-3 px-4 py-2">
                  <Link href={x.href} className="min-w-0 truncate text-sm hover:underline">{x.title}</Link>
                  <div className="flex shrink-0 items-center gap-2">
                    {x.overdue ? <Badge variant="outline" className="border-destructive/40 text-destructive">Overdue</Badge> : null}
                    <Badge variant="outline">{SEVERITY_LABEL[x.severity]}</Badge>
                  </div>
                </li>
              ))}
            </ul>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}
