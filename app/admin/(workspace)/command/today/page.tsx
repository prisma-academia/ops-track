import Link from "next/link";
import { prisma } from "@/lib/db/client";
import { requireTenantPage } from "@/lib/auth/page-guards";
import { hasPermission, PERMISSIONS } from "@/lib/auth/permissions";
import { getTenantPolicy } from "@/lib/tenant/policy";
import { resolveActiveOrgId } from "@/lib/auth/org-scope";
import { canReadBrief, latestBrief } from "@/lib/ai/tenant-api";
import { tasksFor, type Task } from "@/lib/tasks/inbox";
import { DAY_STEPS, stationHome, stepOf } from "@/lib/tasks/home";
import { loadWorkspaceAccess } from "@/lib/workspace/nav-server";
import { formatDateTime, formatDecimal, formatMoney } from "@/lib/format";
import { procurementHome } from "@/lib/command/procurement-home";
import { MorningBriefCard } from "@/components/ai/morning-brief-card";
import { PageHeader } from "@/components/shell";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { LiveRefresh } from "@/components/notifications/live-refresh";

export const metadata = { title: "Today" };

const TONE: Record<Task["tone"], { ring: string; badge: string; label: string }> = {
  critical: { ring: "border-destructive/50", badge: "border-destructive/40 text-destructive", label: "Act now" },
  warning: { ring: "border-amber-500/40", badge: "border-amber-500/40 text-amber-700 dark:text-amber-300", label: "Waiting" },
  normal: { ring: "border-border", badge: "", label: "When you can" },
};

function greeting(hour: number) {
  return hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
}

/** The day's place in open → close → review → approved → locked, as dots plus words (never colour alone). */
function DaySteps({ status, label }: { status: Parameters<typeof stepOf>[0]; label: string }) {
  const at = stepOf(status);
  const word = status === "RETURNED" ? "Sent back" : status === "REOPENED" ? "Reopened" : at < 0 ? "Not started" : DAY_STEPS[at];
  return (
    <span className="inline-flex items-center gap-2">
      <span aria-hidden="true" className="inline-flex gap-1">
        {DAY_STEPS.map((s, i) => (
          <span key={s} className={cn("size-2 rounded-full", i <= at ? (status === "RETURNED" ? "bg-destructive" : "bg-primary") : "bg-muted-foreground/30")} />
        ))}
      </span>
      <span className={cn("text-xs", status === "RETURNED" ? "text-destructive" : "text-muted-foreground")}>
        <span className="sr-only">{label}: </span>{word}
      </span>
    </span>
  );
}

/**
 * UX-004: the role home. Everyone gets what is waiting on them; station
 * people also get their stations' day (ST-1) or the station table (EX-3);
 * owners and approvers get a way into the Command Center. Fleet-only
 * tenants reach this page too (it sits in the module-free workspace group).
 */
export default async function TodayPage() {
  const actor = await requireTenantPage();
  const access = await loadWorkspaceAccess(actor);
  const orgId = await resolveActiveOrgId(actor);
  const modules = (actor.activeModules ?? []).filter((m) => (m === "STATION" ? access.hasStation : access.hasFleet));
  const canApprove = actor.isOwner || hasPermission(actor, PERMISSIONS.TENANT_STATION_DAY_APPROVE.key);
  const showStations = modules.includes("STATION") && (canApprove || hasPermission(actor, PERMISSIONS.TENANT_STATION_DAY_OPERATE.key));
  const showBrief = canReadBrief(actor);
  // UX-004 sweep: procurement home (depot stock and exposure) for fleet report readers.
  const showProcurement = modules.includes("FLEET") && (actor.isOwner || access.fleetPermissions.has(PERMISSIONS.TENANT_FLEET_REPORTS_READ.key));
  const [tasks, brief, me, policy, stations, procurement] = await Promise.all([
    tasksFor(actor, { orgId, modules }),
    showBrief ? latestBrief(actor.tenantId) : Promise.resolve(null),
    prisma.tenantUser.findUnique({ where: { id: actor.userId }, select: { firstName: true } }),
    getTenantPolicy(actor.tenantId),
    showStations ? stationHome({ tenantId: actor.tenantId, userId: actor.userId, orgId }) : Promise.resolve(null),
    showProcurement ? procurementHome(actor.tenantId) : Promise.resolve(null),
  ]);
  const hour = Number(new Intl.DateTimeFormat("en-GB", { hour: "numeric", hour12: false, timeZone: policy.timezone }).format(new Date()));
  const total = tasks.reduce((n, t) => n + t.count, 0);
  const commandCenter = canApprove || (access.hasFleet && (actor.isOwner || access.fleetPermissions.has(PERMISSIONS.TENANT_FLEET_TRANSPORTS_READ.key)));
  const multi = (stations?.rows.length ?? 0) > 1;

  return (
    <div className="flex flex-col gap-6">
      {/* NOT-006 follow-up: refresh when a station day moves on. */}
      <LiveRefresh kinds={["station_day"]} />
      <div className="flex flex-col gap-1">
        <PageHeader title={`${greeting(hour)}${me?.firstName ? `, ${me.firstName}` : ""}`} />
        <p className="-mt-4 text-sm text-muted-foreground">
          {tasks.length ? `${total} thing${total === 1 ? "" : "s"} waiting on you, most urgent first.` : "Nothing is waiting on you right now."}
          {commandCenter ? <> <Link href="/admin/command/center" className="text-primary hover:underline">Open the Command Center</Link> for yesterday&apos;s figures.</> : null}
        </p>
      </div>
      {showBrief ? <MorningBriefCard initial={brief} canRebuild={actor.isOwner} /> : null}
      <section aria-labelledby="tasks-h" className="flex flex-col gap-3">
        <h2 id="tasks-h" className="sr-only">Your tasks</h2>
        {tasks.length ? (
          <ul className="grid gap-3 md:grid-cols-2">
            {tasks.map((t) => (
              <li key={t.key}>
                <Link href={t.href} className={cn("flex h-full items-start justify-between gap-4 rounded-xl border bg-card p-4 transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", TONE[t.tone].ring)}>
                  <div className="flex flex-col gap-1">
                    <span className="font-medium">{t.title}</span>
                    <span className="text-sm text-muted-foreground">{t.detail}</span>
                    {t.since ? <span className="text-xs text-muted-foreground">Oldest since {formatDateTime(t.since, policy.timezone)}</span> : null}
                  </div>
                  <div className="flex flex-col items-end gap-2">
                    <span className="text-2xl font-semibold tabular-nums">{t.count}</span>
                    <Badge variant="outline" className={TONE[t.tone].badge}>{TONE[t.tone].label}</Badge>
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <div className="rounded-xl border border-dashed p-8 text-center text-sm text-muted-foreground">
            All clear. New exceptions, days to review, trips, documents and client requests will show up here.
          </div>
        )}
      </section>

      {stations && stations.rows.length ? (
        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-2">
            <CardTitle className="text-base">{multi ? "Your stations" : stations.rows[0]!.name}</CardTitle>
            <Link href="/admin/command/approvals" className="text-sm text-primary hover:underline">Station days</Link>
          </CardHeader>
          <CardContent>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <caption className="sr-only">Each station: where today&apos;s and yesterday&apos;s day are, yesterday&apos;s litres and stock variance. Stations needing attention first.</caption>
                <thead className="text-left text-xs text-muted-foreground">
                  <tr>
                    {multi ? <th scope="col" className="py-1.5 pr-3 font-medium">Station</th> : null}
                    <th scope="col" className="py-1.5 pr-3 font-medium">Today</th>
                    <th scope="col" className="py-1.5 pr-3 font-medium">Yesterday</th>
                    <th scope="col" className="py-1.5 pr-3 text-right font-medium">Litres yesterday</th>
                    <th scope="col" className="py-1.5 text-right font-medium">Variance</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {stations.rows.map((s) => (
                    <tr key={s.stationId}>
                      {multi ? <th scope="row" className="py-2 pr-3 text-left font-normal">{s.name}</th> : null}
                      <td className="py-2 pr-3"><DaySteps status={s.today} label="Today" /></td>
                      <td className="py-2 pr-3"><DaySteps status={s.yesterday} label="Yesterday" /></td>
                      <td className="py-2 pr-3 text-right tabular-nums">{s.litresYesterday === null ? "—" : `${formatDecimal(s.litresYesterday, 0)} L`}</td>
                      <td className={cn("py-2 text-right tabular-nums", s.varianceOver ? "text-amber-700 dark:text-amber-300" : "")}>
                        {s.variancePct === null ? "—" : `${formatDecimal(s.variancePct, 2)}%`}
                        {s.varianceOver ? <span> ⚠<span className="sr-only"> beyond tolerance</span></span> : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      ) : null}

      {procurement ? (
        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-2">
            <CardTitle className="text-base">Depot stock and exposure</CardTitle>
            <Link href="/admin/fleet/exposure" className="text-sm text-primary hover:underline">Open</Link>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <dl className="grid grid-cols-2 gap-3 text-sm lg:grid-cols-4">
              <div>
                <dt className="text-xs text-muted-foreground">At the depot, not lifted</dt>
                <dd className="font-semibold tabular-nums">{formatDecimal(procurement.atDepotLitres, 0)} L</dd>
                <dd className="text-xs text-muted-foreground tabular-nums">{formatMoney(procurement.atDepotValue, { compact: procurement.atDepotValue >= 1_000_000 })}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Paid, not lifted</dt>
                <dd className="font-semibold tabular-nums">{formatMoney(procurement.paidNotLifted, { compact: procurement.paidNotLifted >= 1_000_000 })}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">On trucks now</dt>
                <dd className="font-semibold tabular-nums">{formatDecimal(procurement.inTransitLitres, 0)} L</dd>
                <dd className="text-xs text-muted-foreground tabular-nums">{formatMoney(procurement.inTransitValue, { compact: procurement.inTransitValue >= 1_000_000 })}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Supplier credit notes</dt>
                <dd className="font-semibold tabular-nums">{formatMoney(procurement.creditValue, { compact: procurement.creditValue >= 1_000_000 })}</dd>
              </div>
            </dl>
            {procurement.staleOrders ? (
              <p className="text-sm text-amber-700 dark:text-amber-300">
                {formatDecimal(procurement.staleLitres, 0)} L on {procurement.staleOrders} order{procurement.staleOrders === 1 ? "" : "s"} waiting at the depot for over 30 days.
              </p>
            ) : null}
            {procurement.depots.length ? (
              <ul className="flex flex-col divide-y divide-border text-sm">
                {procurement.depots.map((d) => (
                  <li key={`${d.depot}|${d.productType}`} className="flex items-center justify-between gap-3 py-2">
                    <span className="min-w-0 truncate">{d.depot} · {d.productType}</span>
                    <span className="shrink-0 tabular-nums text-muted-foreground">{formatDecimal(d.litres, 0)} L · oldest {d.oldestDays} d</span>
                  </li>
                ))}
              </ul>
            ) : null}
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
