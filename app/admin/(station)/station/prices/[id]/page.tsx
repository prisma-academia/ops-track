import { notFound } from "next/navigation"
import { prisma } from "@/lib/db/client"
import { requireTenantPage } from "@/lib/auth/page-guards"
import { PERMISSIONS } from "@/lib/auth/permissions"
import { resolveActiveOrgId } from "@/lib/auth/org-scope"
import { PriceDetails } from "./price-details"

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

  return (
    <PriceDetails
      station={JSON.parse(JSON.stringify(station))}
      prices={JSON.parse(JSON.stringify(prices))}
    />
  )
}
