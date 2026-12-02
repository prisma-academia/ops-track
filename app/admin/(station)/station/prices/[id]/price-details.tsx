"use client"

import Link from "next/link"
import { format, formatDistanceToNow } from "date-fns"
import type { ProductType } from "@/lib/generated/prisma/client"
import { ArrowLeft } from "lucide-react"
import type { ColumnDef } from "@tanstack/react-table"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { DataTable } from "@/components/data-table"
import { formatNaira, PriceSparkline, StationPriceAvatar } from "../price-visuals"

type Station = {
  id: string
  name: string
  code: string
  state: string | null
  lga: string | null
  ward: string | null
  location: string | null
}

type PriceRow = {
  id: string
  productType: ProductType
  pricePerLiter: number
  effectiveFrom: string
}

const FUEL_TYPES = ["PMS", "AGO", "DPK", "LPG"] as const
const FUEL_LABELS: Record<string, string> = {
  PMS: "PMS (Petrol)",
  AGO: "AGO (Diesel)",
  DPK: "DPK (Kerosene)",
  LPG: "LPG (Gas)",
}

type HistoryRecord = PriceRow & {
  previousPrice: number | null
}

const historyColumns: ColumnDef<HistoryRecord>[] = [
  {
    accessorKey: "productType",
    header: "Product",
    cell: ({ row }) => <Badge variant="secondary">{row.original.productType}</Badge>,
  },
  {
    accessorKey: "pricePerLiter",
    header: "Price",
    cell: ({ row }) => (
      <span className="font-mono text-sm tabular-nums">{formatNaira(Number(row.original.pricePerLiter))}</span>
    ),
  },
  {
    id: "change",
    header: "Change",
    cell: ({ row }) => {
      const current = Number(row.original.pricePerLiter)
      const previous = row.original.previousPrice
      if (previous == null) return <span className="text-sm text-muted-foreground">—</span>
      const delta = current - previous
      if (delta === 0) return <span className="text-sm text-muted-foreground">No change</span>
      const up = delta > 0
      return (
        <span className={up ? "font-mono text-sm text-emerald-600" : "font-mono text-sm text-red-600"}>
          {up ? "+" : "−"}
          {formatNaira(Math.abs(delta))}
        </span>
      )
    },
  },
  {
    accessorKey: "effectiveFrom",
    header: "Effective From",
    cell: ({ row }) => (
      <span className="text-sm text-muted-foreground">
        {format(new Date(row.original.effectiveFrom), "MMM d, yyyy 'at' h:mm a")}
      </span>
    ),
  },
  {
    id: "timeAgo",
    header: "Time Ago",
    cell: ({ row }) => (
      <span className="text-sm text-muted-foreground">
        {formatDistanceToNow(new Date(row.original.effectiveFrom), { addSuffix: true })}
      </span>
    ),
  },
]

export function PriceDetails({ station, prices }: { station: Station; prices: PriceRow[] }) {
  const byProduct = FUEL_TYPES.map((fuelType) => {
    const records = prices.filter((price) => price.productType === fuelType)
    const series = [...records].reverse().map((record) => Number(record.pricePerLiter))
    const current = records[0] ? Number(records[0].pricePerLiter) : null
    const previous = records[1] ? Number(records[1].pricePerLiter) : null
    return { fuelType, records, series, current, previous }
  })

  const history: HistoryRecord[] = prices.map((price) => {
    const older = prices.find(
      (candidate) =>
        candidate.productType === price.productType &&
        new Date(candidate.effectiveFrom).getTime() < new Date(price.effectiveFrom).getTime(),
    )
    return {
      ...price,
      pricePerLiter: Number(price.pricePerLiter),
      previousPrice: older ? Number(older.pricePerLiter) : null,
    }
  })

  const location = [station.lga, station.state].filter(Boolean).join(", ")

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-4">
        <Button variant="outline" size="icon" asChild className="shrink-0 h-9 w-9">
          <Link href="/admin/station/prices">
            <ArrowLeft className="size-4" />
          </Link>
        </Button>
        <div className="flex items-center gap-3 min-w-0">
          <StationPriceAvatar name={station.name} />
          <div className="min-w-0">
            <h1 className="text-xl font-semibold text-foreground truncate">{station.name}</h1>
            <p className="mt-1 text-sm text-muted-foreground">
              <span className="font-mono">{station.code}</span>
              {location ? ` · ${location}` : ""} · Price history
            </p>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {byProduct.map((product) => {
          const delta = product.current != null && product.previous != null ? product.current - product.previous : null
          const up = delta != null && delta > 0
          return (
            <Card key={product.fuelType}>
              <CardHeader className="pb-2">
                <CardDescription>{FUEL_LABELS[product.fuelType]}</CardDescription>
                <CardTitle className="font-mono text-2xl tabular-nums">
                  {product.current == null ? "—" : formatNaira(product.current)}
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                <p className="text-sm text-muted-foreground">
                  {delta == null ? (
                    "No earlier price"
                  ) : delta === 0 ? (
                    "Unchanged from previous price"
                  ) : (
                    <span className={up ? "text-emerald-600" : "text-red-600"}>
                      {up ? "Up " : "Down "}
                      {formatNaira(Math.abs(delta))}
                    </span>
                  )}
                </p>
                <PriceSparkline id={`${station.id}-${product.fuelType}-detail`} values={product.series} height={56} />
              </CardContent>
            </Card>
          )
        })}
      </div>

      <DataTable
        columns={historyColumns}
        data={history}
        title="Price history"
        description="Every recorded pump price for this station, newest first."
        pageSize={15}
        empty="No price history for this station."
      />
    </div>
  )
}
