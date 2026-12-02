"use client"

import { useMemo } from "react"
import { formatDistanceToNow } from "date-fns"
import type { ProductType } from "@/lib/generated/prisma/client"

import { ColumnDef } from "@tanstack/react-table"

import { DataTable } from "@/components/data-table"
import { formatNaira, PriceSparkline, PriceTrend, StationPriceAvatar } from "./price-visuals"

type Station = {
  id: string
  name: string
  code: string
  state: string | null
  lga: string | null
  ward: string | null
  location: string | null
}

type PriceControlRow = {
  id: string
  stationId: string
  productType: ProductType
  pricePerLiter: number
  effectiveFrom: string
}

type FuelSnapshot = { price: number; lastUpdate: string; date: Date; series: number[] }

type MappedStation = Station & {
  fuels: {
    PMS?: FuelSnapshot
    AGO?: FuelSnapshot
    DPK?: FuelSnapshot
    LPG?: FuelSnapshot
  }
}

const FUEL_TYPES = ["PMS", "AGO", "DPK", "LPG"] as const

function chronologicalSeries(records: PriceControlRow[]) {
  return [...records]
    .reverse()
    .slice(-12)
    .map((record) => Number(record.pricePerLiter))
}

function PriceCell({ product, sparkId }: { product?: FuelSnapshot; sparkId: string }) {
  if (!product) return <span className="text-muted-foreground text-sm">—</span>
  return (
    <div className="flex items-center gap-2 min-w-[132px]">
      <div className="flex items-center gap-1">
        <span className="font-mono text-sm tabular-nums">{formatNaira(product.price)}</span>
        <PriceTrend values={product.series} />
      </div>
      <div className="w-16 shrink-0">
        <PriceSparkline id={sparkId} values={product.series} />
      </div>
    </div>
  )
}

export function PricesManager({
  stations,
  currentPrices,
  allPrices,
}: {
  stations: Station[]
  currentPrices: PriceControlRow[]
  allPrices: PriceControlRow[]
}) {
  const priceHistoryIndex = useMemo(() => {
    const index: Record<string, Record<string, PriceControlRow[]>> = {}
    for (const price of allPrices) {
      if (!index[price.stationId]) index[price.stationId] = {}
      if (!index[price.stationId][price.productType]) index[price.stationId][price.productType] = []
      index[price.stationId][price.productType].push(price)
    }
    return index
  }, [allPrices])

  const stationsData = useMemo<MappedStation[]>(() => {
    return stations.map((station) => {
      const fuels: MappedStation["fuels"] = {}
      const stationPrices = currentPrices.filter((price) => price.stationId === station.id)
      const history = priceHistoryIndex[station.id] ?? {}

      for (const price of stationPrices) {
        fuels[price.productType] = {
          price: Number(price.pricePerLiter),
          date: new Date(price.effectiveFrom),
          lastUpdate: formatDistanceToNow(new Date(price.effectiveFrom), { addSuffix: true }),
          series: chronologicalSeries(history[price.productType] ?? [price]),
        }
      }
      return { ...station, fuels }
    })
  }, [stations, currentPrices, priceHistoryIndex])

  const columns = useMemo<ColumnDef<MappedStation>[]>(
    () => [
      {
        accessorKey: "name",
        header: "Station",
        cell: ({ row }) => {
          const place = [row.original.state, row.original.lga].filter(Boolean).join(" - ") || "—"
          return (
            <div className="flex items-center gap-3 py-1 w-[280px] max-w-[280px]">
              <StationPriceAvatar name={row.original.name} />
              <div className="min-w-0 flex-1 overflow-hidden">
                <p className="truncate font-medium" title={row.original.name}>
                  {row.original.name}
                </p>
                <p className="truncate text-xs text-muted-foreground" title={place}>
                  {place}
                </p>
              </div>
            </div>
          )
        },
      },
      ...FUEL_TYPES.map(
        (fuelType): ColumnDef<MappedStation> => ({
          id: fuelType.toLowerCase(),
          header: fuelType,
          cell: ({ row }) => (
            <PriceCell product={row.original.fuels[fuelType]} sparkId={`${row.original.id}-${fuelType}`} />
          ),
        }),
      ),
    ],
    [],
  )

  return (
    <DataTable
      columns={columns}
      data={stationsData}
      searchKey="name"
      searchPlaceholder="Search stations..."
      pageSize={15}
      empty="No stations match your search."
      rowHref={(row) => `/admin/station/prices/${row.id}`}
    />
  )
}
