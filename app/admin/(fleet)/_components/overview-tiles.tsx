import { cache } from "react"

import EarningReportChart from "@/components/charts/earn-report"
import SalesOverviewChart from "@/components/charts/sales-overview"
import { inTenantContext } from "@/lib/db/page-context"

import { getFleetOverviewData } from "../_data/fleet-overview"
import { Overview } from "./overview"
import { PerformersSection } from "./performers-section"

/**
 * UX-009: the fleet overview as tiles that each stream in behind their own
 * Suspense boundary (`11` §6). The figures still come from one query set,
 * memoised per request, so the tiles share it instead of running it three
 * times; the greeting, filter, checklist and brief no longer wait for it.
 */
export type OverviewQuery = {
  tenantId: string
  period?: string
  fromIso: string
  toIso: string
  currency: string
  timeZone: string
}

const loadFleetOverview = cache((tenantId: string, period: string | undefined, fromIso: string, toIso: string, currency: string, timeZone: string) =>
  inTenantContext(tenantId, () =>
    getFleetOverviewData(tenantId, period, { from: new Date(fromIso), to: new Date(toIso) }, { currency, timeZone }),
  ),
)

const load = (q: OverviewQuery) => loadFleetOverview(q.tenantId, q.period, q.fromIso, q.toIso, q.currency, q.timeZone)

export async function KpiTiles({ q }: { q: OverviewQuery }) {
  return <Overview data={await load(q)} />
}

export async function ChartTiles({ q }: { q: OverviewQuery }) {
  const data = await load(q)
  return (
    <div className="col-span-full grid gap-4 md:grid-cols-3">
      <div className="md:col-span-2">
        <SalesOverviewChart data={data} />
      </div>
      <div>
        <EarningReportChart data={data} />
      </div>
    </div>
  )
}

export async function PerformerTiles({ q }: { q: OverviewQuery }) {
  const data = await load(q)
  return (
    <div className="col-span-full">
      <PerformersSection data={data} />
    </div>
  )
}

