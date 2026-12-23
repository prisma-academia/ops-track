import { notFound } from "next/navigation"
import { prisma } from "@/lib/db/client"
import { requireTenantPage } from "@/lib/auth/page-guards"
import { PERMISSIONS } from "@/lib/auth/permissions"
import { resolveActiveOrgId } from "@/lib/auth/org-scope"
import { PriceDetails } from "./price-details"
import { MarginImpactView } from "./margin-impact"
import { priceMarginImpact } from "@/lib/pricing/margin-impact"

export const metadata = { title: "Price Control" }

export default async function PriceDetailsPage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  const { id } = await params
  const actor = await requireTenantPage(PERMISSIONS.TENANT_PRICES_READ.key)
  const activeOrgId = await resolveActiveOrgId(actor)

  const station = await prisma.station.findFirst({
    where: {
      id,
      tenantId: actor.tenantId,
      ...(activeOrgId ? { organizationId: activeOrgId } : {}),
    },
    select: {
      id: true,
      name: true,
      code: true,
      state: true,
      lga: true,
      ward: true,
      location: true,
    },
  })

  if (!station) notFound()

  const prices = await prisma.priceControl.findMany({
    where: { tenantId: actor.tenantId, stationId: station.id },
    orderBy: { effectiveFrom: "desc" },
  })

  // PRC-003 (US-6.3): what each price did to margin and volume.
  const impact = await priceMarginImpact(actor.tenantId, station.id)

  return (
    <div className="space-y-6">
      <PriceDetails
        station={JSON.parse(JSON.stringify(station))}
        prices={JSON.parse(JSON.stringify(prices))}
      />
      <MarginImpactView data={{ periods: impact.periods, simulator: impact.simulator, windowDays: impact.windowDays }} />
    </div>
  )
}
