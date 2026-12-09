import { prisma } from "@/lib/db/client"
import { formatTruckLabel } from "@/lib/utils"

export type FleetMapStop = {
  id: string
  name: string
  latitude: number | null
  longitude: number | null
  litersDespatched: number
  litersReceived: number | null
}

export type FleetMapTruck = {
  id: string
  label: string
  transporter: string
  driver: string | null
  status: "IN_TRANSIT" | "COMPLETED" | "CANCELLED" | "LOSS"
  productType: string | null
  destination: string
  litersCarried: number
  litersDelivered: number
  litersLost: number
  /** 0..1 — share of the carried volume already received at destinations. */
  progress: number
  dispatchedAt: string
  orderRef: string | null
  origin: { name: string; latitude: number | null; longitude: number | null }
  stops: FleetMapStop[]
}

const toNum = (v: unknown): number | null => {
  if (v === null || v === undefined) return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

/** Transports on the road plus anything finished in the last 7 days. */
export async function getFleetMapData(tenantId: string): Promise<FleetMapTruck[]> {
  const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000)

  const [transports, depots] = await Promise.all([
    prisma.transport.findMany({
      where: {
        tenantId,
        OR: [{ status: "IN_TRANSIT" }, { createdAt: { gte: since } }],
      },
      orderBy: { createdAt: "desc" },
      take: 200,
      include: {
        truck: { select: { name: true, plateNumber: true, truckNumber: true } },
        transporter: { select: { name: true } },
        driver: { select: { firstName: true, lastName: true } },
        order: { select: { id: true, sourceDepot: true } },
        deliveries: {
          orderBy: { createdAt: "asc" },
          select: {
            id: true,
            litersDespatched: true,
            litersReceived: true,
            station: { select: { name: true, latitude: true, longitude: true } },
            customer: { select: { name: true } },
          },
        },
        lossLogs: { select: { lostQuantity: true } },
      },
    }),
    prisma.depot.findMany({
      where: { tenantId },
      select: { name: true, latitude: true, longitude: true },
    }),
  ])

  return transports.map((t) => {
    const depot = depots.find(
      (d) => d.name.toLowerCase() === (t.order?.sourceDepot ?? "").trim().toLowerCase(),
    )
    const carried = Number(t.litersCarried) || 0
    const received = t.deliveries.reduce(
      (sum, d) => sum + (d.litersReceived != null ? Number(d.litersReceived) : 0),
      0,
    )
    const lost =
      t.lossLogs.reduce((sum, l) => sum + Number(l.lostQuantity || 0), 0) ||
      Number(t.litersLost || 0)
    const progress =
      t.status === "COMPLETED"
        ? 1
        : carried > 0
          ? Math.max(0, Math.min(1, received / carried))
          : 0

    return {
      id: t.id,
      label: formatTruckLabel(t as Parameters<typeof formatTruckLabel>[0]),
      transporter:
        (t.isOneTime ? t.oneTimeTransporterName : t.transporter?.name)?.trim() || "Unassigned",
      driver:
        (t.driver ? `${t.driver.firstName} ${t.driver.lastName}`.trim() : t.oneTimeDriverName) || null,
      status: t.status,
      productType: t.productType ?? null,
      destination: t.destination,
      litersCarried: carried,
      litersDelivered: received,
      litersLost: lost,
      progress,
      dispatchedAt: t.createdAt.toISOString(),
      orderRef: t.order?.id ?? null,
      origin: {
        name: depot?.name ?? t.order?.sourceDepot ?? "Depot",
        latitude: toNum(depot?.latitude),
        longitude: toNum(depot?.longitude),
      },
      stops: t.deliveries.map((d) => ({
        id: d.id,
        name: d.station?.name ?? d.customer?.name ?? "Stop",
        latitude: toNum(d.station?.latitude),
        longitude: toNum(d.station?.longitude),
        litersDespatched: Number(d.litersDespatched) || 0,
        litersReceived: d.litersReceived != null ? Number(d.litersReceived) : null,
      })),
    }
  })
}
