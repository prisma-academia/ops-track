import Link from "next/link";
import { redirect } from "next/navigation";
import { requireTenantPage } from "@/lib/auth/page-guards";
import { hasPermission, PERMISSIONS } from "@/lib/auth/permissions";
import { resolveActiveOrgId } from "@/lib/auth/org-scope";
import { canReadBrief, latestBrief } from "@/lib/ai/tenant-api";
import { commandOverview, type Kpi } from "@/lib/command/overview";
import { formatDate, formatDecimal, formatMoney } from "@/lib/format";
import { SEVERITY_LABEL } from "@/lib/exceptions/rules";
import { MorningBriefCard } from "@/components/ai/morning-brief-card";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";

export const metadata = { title: "Command Center" };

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
  if (k.unit === "naira") return formatMoney(k.value, { compact: k.value >= 1_000_000 });
  if (k.unit === "litres") return `${formatDecimal(k.value, 0)} L`;
  return k.key === "reporting" && k.baseline !== null ? `${k.value} of ${k.baseline}` : String(k.value);
}

function delta(k: Kpi) {
  if (k.unit === "count" || k.baseline === null || k.baseline === 0) return null;
  const pct = ((k.value - k.baseline) / k.baseline) * 100;
  return `${pct >= 0 ? "+" : "−"}${Math.abs(pct).toFixed(0)}% vs 7-day average`;
}

/** CMD-001 (v1): portfolio state in one glance. Mobile-first: brief → KPIs → exceptions → approvals → trips. */
export default async function CommandCenterPage() {
  const actor = await requireTenantPage(undefined, "STATION");
  if (!actor.isOwner && !hasPermission(actor, PERMISSIONS.TENANT_STATION_DAY_APPROVE.key)) redirect("/admin/station");
  const showBrief = canReadBrief(actor);
  const [o, brief] = await Promise.all([
    commandOverview({ tenantId: actor.tenantId, userId: actor.userId, orgId: await resolveActiveOrgId(actor), modules: actor.activeModules ?? [] }),
    showBrief ? latestBrief(actor.tenantId) : Promise.resolve(null),
  ]);

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-5">
      <div>
        <h1 className="text-xl font-semibold">Command Center</h1>
        <p className="text-sm text-muted-foreground">Yesterday ({formatDate(`${o.yesterday}T12:00:00Z`)}) across your stations. Every figure opens its records.</p>
      </div>

      {showBrief ? <MorningBriefCard initial={brief} canRebuild={actor.isOwner} /> : null}

      <section aria-labelledby="kpi-h" className="flex flex-col gap-2">
        <h2 id="kpi-h" className="text-sm font-medium text-muted-foreground">Yesterday</h2>
        {!o.hasData ? (
          <p className="rounded-xl border border-dashed border-border p-6 text-sm text-muted-foreground">
            No station day was submitted for yesterday yet. Figures appear here as soon as one is.
          </p>
        ) : (
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {o.kpis.map((k) => (
              <Link key={k.key} href={k.href} className={cn("rounded-xl border bg-card p-4 transition-colors hover:bg-muted/40 focus-visible:outline-2 focus-visible:outline-ring", TONE[k.tone].ring)}>
                <p className="text-xs text-muted-foreground">{k.label}</p>
                <p className="mt-1 text-2xl font-semibold tabular-nums">{show(k)}</p>
                <p className={cn("mt-1 text-xs", TONE_TEXT[k.tone])}>{TONE[k.tone].label ?? delta(k) ?? "\u00a0"}</p>
              </Link>
            ))}
          </div>
        )}
      </section>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-2">
          <CardTitle className="text-base">Exceptions</CardTitle>
          <Link href="/admin/station/exceptions" className="text-sm text-primary hover:underline">Open inbox</Link>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <div className="flex flex-wrap gap-4 text-sm">
            <Link href="/admin/station/exceptions" className="hover:underline"><span className="font-semibold tabular-nums">{o.exceptions.counts.total}</span> open</Link>
            <Link href="/admin/station/exceptions" className={cn("hover:underline", o.exceptions.counts.overdue ? "text-destructive" : "")}>
              <span className="font-semibold tabular-nums">{o.exceptions.counts.overdue}</span> overdue
            </Link>
            <Link href="/admin/station/exceptions" className="hover:underline"><span className="font-semibold tabular-nums">{o.exceptions.counts.awaitingVerification}</span> to verify</Link>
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

      <div className="grid gap-3 sm:grid-cols-2">
        <Link href="/admin/station/day-review" className="rounded-xl border bg-card p-4 hover:bg-muted/40">
          <p className="text-xs text-muted-foreground">Station days awaiting review</p>
          <p className="mt-1 text-2xl font-semibold tabular-nums">{o.approvals.stationDays}</p>
        </Link>
        {o.trips ? (
          <Link href="/admin/dispatch" className="rounded-xl border bg-card p-4 hover:bg-muted/40">
            <p className="text-xs text-muted-foreground">Trucks in transit</p>
            <p className="mt-1 text-2xl font-semibold tabular-nums">{o.trips.inTransit}</p>
          </Link>
        ) : null}
      </div>
    </div>
  );
}
