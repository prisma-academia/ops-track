import { Suspense } from "react"

import { MorningBriefTile } from "@/components/ai/morning-brief-tile"
import { TileBoundary } from "@/components/ds/tile-boundary"
import { DashboardDateRangeFilter } from "@/components/dashboards/dashboard-date-range-filter"
import { OnboardingChecklist } from "@/components/tenant/onboarding-checklist"
import { Card, CardAction, CardHeader, CardTitle } from "@/components/ui/card"
import { requireTenantPage } from "@/lib/auth/page-guards"
import { PERMISSIONS } from "@/lib/auth/permissions"
import { tenantScope, tenantUsersRepo } from "@/lib/db/repositories"
import { formatLongDate } from "@/lib/format"
import { tenantFormatPrefs } from "@/lib/format/tenant"
import { zonedDashboardRange } from "@/lib/reports/date-range"

import { ChartsSkeleton, KpiTilesSkeleton, PerformersSkeleton } from "../_components/overview-skeletons"
import { ChartTiles, KpiTiles, PerformerTiles, type OverviewQuery } from "../_components/overview-tiles"

export default async function FleetOverviewPage({
  searchParams,
}: {
  searchParams: Promise<{ period?: string; from?: string; to?: string }>
}) {
  const { period, from, to } = await searchParams
  const actor = await requireTenantPage(PERMISSIONS.TENANT_FLEET_READ.key, "FLEET")
  const [prefs, userName] = await Promise.all([
    tenantFormatPrefs(actor.tenantId),
    tenantUsersRepo(tenantScope()).displayName(actor.userId),
  ])

  // UX-007: the filter's days are calendar days in the tenant's time zone.
  const range = zonedDashboardRange({ from, to }, prefs.timeZone)
  const q: OverviewQuery = {
    tenantId: actor.tenantId,
    period,
    fromIso: range.from.toISOString(),
    toIso: range.to.toISOString(),
    currency: prefs.currency,
    timeZone: prefs.timeZone,
  }
  // A new range shows the skeletons again instead of the old figures.
  const key = `${range.days.from}:${range.days.to}`

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <CardTitle className="text-xl font-bold tracking-tight">
              Hi, Welcome back! {userName}
            </CardTitle>
            <p className="text-xs text-muted-foreground mt-1">{formatLongDate(new Date(), prefs.timeZone)}</p>
          </div>
          <CardAction className="flex items-center gap-2">
            <DashboardDateRangeFilter />
          </CardAction>
        </CardHeader>
      </Card>

      <Suspense fallback={null}>
        <OnboardingChecklist tenantId={actor.tenantId} module="FLEET" isOwner={actor.isOwner} />
      </Suspense>
      <TileBoundary title="Morning brief">
        <Suspense fallback={null}>
          <MorningBriefTile actor={actor} />
        </Suspense>
      </TileBoundary>

      <section className="grid gap-3 md:grid-cols-2 space-y-3">
        {/* UX-009: one failing tile shows its own error and retry, not the module error page. */}
        <TileBoundary key={`kpi-${key}`} title="Fleet figures">
          <Suspense fallback={<KpiTilesSkeleton />}>
            <KpiTiles q={q} />
          </Suspense>
        </TileBoundary>
        <TileBoundary key={`charts-${key}`} title="Charts">
          <Suspense fallback={<ChartsSkeleton />}>
            <ChartTiles q={q} />
          </Suspense>
        </TileBoundary>
        <TileBoundary key={`performers-${key}`} title="Top performers">
          <Suspense fallback={<PerformersSkeleton />}>
            <PerformerTiles q={q} />
          </Suspense>
        </TileBoundary>
      </section>
    </div>
  )
}
