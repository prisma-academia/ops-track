"use client"

import { useMemo, useState } from "react"
import { useRouter } from "next/navigation"
import { format, formatDistanceToNow } from "date-fns"
import { toast } from "sonner"
import { apiPost } from "@/lib/client/api"
import type { ProductType } from "@/lib/generated/prisma/client"

import {
  ColumnDef,
  RowSelectionState,
  flexRender,
  getCoreRowModel,
  getFilteredRowModel,
  getPaginationRowModel,
  useReactTable,
} from "@tanstack/react-table"

import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { FormattedNumberInput as NumberInput } from "@/components/ui/formatted-number-input"
import { Label } from "@/components/ui/label"
import { Separator } from "@/components/ui/separator"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Fuel, Save, Search, Store } from "lucide-react"
import { StationPriceAvatar } from "../price-visuals"
import SpinnerEllipsis from "@/components/spinner-ellipsis"

// ── Types ────────────────────────────────────────────────────────────────────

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

type MappedStation = Station & {
  fuels: {
    PMS?: { price: number; lastUpdate: string; date: Date }
    AGO?: { price: number; lastUpdate: string; date: Date }
    DPK?: { price: number; lastUpdate: string; date: Date }
    LPG?: { price: number; lastUpdate: string; date: Date }
  }
}

const FUEL_TYPES = ["PMS", "AGO", "DPK", "LPG"] as const
const FUEL_LABELS: Record<string, string> = {
  PMS: "PMS (Petrol)",
  AGO: "AGO (Diesel)",
  DPK: "DPK (Kerosene)",
  LPG: "LPG (Gas)",
}

// ── Price Cell ───────────────────────────────────────────────────────────────

function PriceCell({ product }: { product?: { price: number } }) {
  if (!product) return <span className="text-muted-foreground text-sm">—</span>
  return (
    <span className="font-mono text-sm tabular-nums">
      ₦{product.price.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
    </span>
  )
}

// ── Main Component ───────────────────────────────────────────────────────────

export function UpdatePricesManager({
  stations,
  currentPrices,
}: {
  stations: Station[]
  currentPrices: PriceControlRow[]
}) {
  const router = useRouter()
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [showConfirmDialog, setShowConfirmDialog] = useState(false)

  const [editingPrices, setEditingPrices] = useState<{
    PMS: string
    AGO: string
    DPK: string
    LPG: string
  }>({
    PMS: "",
    AGO: "",
    DPK: "",
    LPG: "",
  })

  const [selectedStations, setSelectedStations] = useState<RowSelectionState>({})
  const [effectiveDateTime, setEffectiveDateTime] = useState<string>("")
  const [searchQuery, setSearchQuery] = useState("")

  // Map stations data to include current active fuels
  const stationsData = useMemo<MappedStation[]>(() => {
    return stations.map((station) => {
      const fuels: MappedStation["fuels"] = {}
      const stationPrices = currentPrices.filter((p) => p.stationId === station.id)

      for (const p of stationPrices) {
        fuels[p.productType] = {
          price: Number(p.pricePerLiter),
          date: new Date(p.effectiveFrom),
          lastUpdate: formatDistanceToNow(new Date(p.effectiveFrom), { addSuffix: true }),
        }
      }
      return { ...station, fuels }
    })
  }, [stations, currentPrices])

  // Average prices across all stations
  const averages = useMemo(() => {
    const sums: Record<string, number> = { PMS: 0, AGO: 0, DPK: 0, LPG: 0 }
    const counts: Record<string, number> = { PMS: 0, AGO: 0, DPK: 0, LPG: 0 }

    for (const s of stationsData) {
      for (const ft of FUEL_TYPES) {
        const fuel = s.fuels[ft]
        if (fuel) {
          sums[ft] += fuel.price
          counts[ft]++
        }
      }
    }

    return Object.fromEntries(
      FUEL_TYPES.map((ft) => [ft, counts[ft] ? sums[ft] / counts[ft] : 0])
    ) as Record<string, number>
  }, [stationsData])

  const updatePrice = (fuelType: keyof typeof editingPrices, value: string) => {
    setEditingPrices((prev) => ({ ...prev, [fuelType]: value }))
  }

  const selectedStationIds = Object.keys(selectedStations).filter(
    (key) => selectedStations[key]
  )

  const pricesPayload = useMemo(() => {
    const payload: Record<string, number> = {}
    for (const ft of FUEL_TYPES) {
      if (editingPrices[ft]) payload[ft] = Number(editingPrices[ft])
    }
    return payload
  }, [editingPrices])

  const initiateSave = () => {
    if (selectedStationIds.length === 0) {
      toast.error("Please select at least one station from the table")
      return
    }
    if (Object.keys(pricesPayload).length === 0) {
      toast.error("Please enter a new price for at least one fuel type")
      return
    }
    setShowConfirmDialog(true)
  }

  const handleConfirmSave = async () => {
    setIsSubmitting(true)

    let effectiveFrom: string | undefined = undefined
    if (effectiveDateTime) {
      effectiveFrom = new Date(effectiveDateTime).toISOString()
    }

    const res = await apiPost<{ applied: number; pending: number }>("/api/tenant/prices/bulk", {
      prices: pricesPayload,
      stationIds: selectedStationIds,
      effectiveFrom,
    })

    setIsSubmitting(false)

    if (res.error) {
      toast.error(res.error.message)
      return
    }

    // PRC-001: big jumps wait for a second person's approval.
    const applied = res.data?.applied ?? 0
    const pending = res.data?.pending ?? 0
    if (pending && !applied) {
      toast.info(`${pending} price change${pending === 1 ? "" : "s"} sent for approval. Prices stay as they are until approved.`)
    } else if (pending) {
      toast.success(`${applied} price change${applied === 1 ? "" : "s"} applied; ${pending} sent for approval.`)
    } else {
      toast.success(`Prices updated at ${selectedStationIds.length} station(s); station managers notified.`)
    }
    setShowConfirmDialog(false)
    router.push("/admin/station/prices")
    router.refresh()
  }

  // Filter stations based on search query
  const filteredStations = useMemo(() => {
    if (!searchQuery) return stationsData
    const query = searchQuery.toLowerCase()
    return stationsData.filter(
      (station) =>
        station.name.toLowerCase().includes(query) ||
        (station.location && station.location.toLowerCase().includes(query)) ||
        station.code.toLowerCase().includes(query)
    )
  }, [searchQuery, stationsData])

  // Table columns
  const columns = useMemo<ColumnDef<MappedStation>[]>(
    () => [
      {
        id: "select",
        header: ({ table }: any) => (
          <Checkbox
            checked={
              table.getIsAllPageRowsSelected() ||
              (table.getIsSomePageRowsSelected() && "indeterminate")
            }
            onCheckedChange={(value: boolean) =>
              table.toggleAllPageRowsSelected(!!value)
            }
            aria-label="Select all"
          />
        ),
        cell: ({ row }: any) => (
          <Checkbox
            checked={row.getIsSelected()}
            onCheckedChange={(value: boolean) => row.toggleSelected(!!value)}
            aria-label="Select row"
          />
        ),
        enableSorting: false,
        enableHiding: false,
      } satisfies ColumnDef<MappedStation>,
      {
        accessorKey: "name",
        header: "Station",
        cell: ({ row }) => (
          <div className="flex items-center gap-3">
            <StationPriceAvatar name={row.original.name} />
            <div className="flex flex-col">
              <span className="font-medium">{row.original.name}</span>
              <span className="text-xs text-muted-foreground font-mono">
                {row.original.code}
              </span>
            </div>
          </div>
        ),
      },
      {
        id: "pms",
        header: "PMS",
        cell: ({ row }) => <PriceCell product={row.original.fuels.PMS} />,
      },
      {
        id: "ago",
        header: "AGO",
        cell: ({ row }) => <PriceCell product={row.original.fuels.AGO} />,
      },
      {
        id: "dpk",
        header: "DPK",
        cell: ({ row }) => <PriceCell product={row.original.fuels.DPK} />,
      },
      {
        id: "lpg",
        header: "LPG",
        cell: ({ row }) => <PriceCell product={row.original.fuels.LPG} />,
      },
    ],
    []
  )

  const table = useReactTable({
    data: filteredStations,
    columns,
    getCoreRowModel: getCoreRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    enableRowSelection: true,
    onRowSelectionChange: setSelectedStations,
    getRowId: (row) => row.id,
    state: {
      rowSelection: selectedStations,
    },
    initialState: {
      pagination: {
        pageSize: 15,
      },
    },
  })

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Fuel className="size-5" />
            Update Prices
          </CardTitle>
          <CardDescription>
            Enter new prices, then select the stations below to apply them.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-6 xl:items-end">
            {FUEL_TYPES.map((ft) => (
              <div key={ft} className="space-y-2">
                <Label htmlFor={`price-${ft}`}>{FUEL_LABELS[ft]}</Label>
                <NumberInput
                  id={`price-${ft}`}
                  placeholder={
                    averages[ft]
                      ? `Avg ${averages[ft].toFixed(2)}`
                      : "0.00"
                  }
                  value={editingPrices[ft]}
                  onChange={(e: any) => updatePrice(ft, e.target.value)}
                  prefixText="₦"
                />
              </div>
            ))}

            <div className="space-y-2">
              <Label htmlFor="effective-at">Effective Date & Time</Label>
              <Input
                id="effective-at"
                type="datetime-local"
                value={effectiveDateTime}
                onChange={(e) => setEffectiveDateTime(e.target.value)}
                className="w-full"
              />
            </div>

            <div className="space-y-2">
              <Button onClick={initiateSave} disabled={isSubmitting} className="w-full gap-2">
                {isSubmitting ? (
                  <>
                    <SpinnerEllipsis />
                    <span>Saving...</span>
                  </>
                ) : (
                  <>
                    <Save className="size-4" />
                    <span>Apply Prices</span>
                  </>
                )}
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      <Card>
          <CardHeader>
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <CardTitle className="flex items-center gap-2">
                  <Store className="size-5" />
                  Network Stations
                </CardTitle>
                <CardDescription>
                  Select stations to apply new prices to.
                </CardDescription>
              </div>
              <div className="relative w-full sm:w-72">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground size-4" />
              <Input
                placeholder="Search stations..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="pl-9"
              />
            </div>
          </div>
        </CardHeader>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              {table.getHeaderGroups().map((headerGroup) => (
                <TableRow key={headerGroup.id}>
                  {headerGroup.headers.map((header) => (
                    <TableHead key={header.id}>
                      {header.isPlaceholder
                        ? null
                        : flexRender(
                            header.column.columnDef.header,
                            header.getContext()
                          )}
                    </TableHead>
                  ))}
                </TableRow>
              ))}
            </TableHeader>
            <TableBody>
              {table.getRowModel().rows?.length ? (
                table.getRowModel().rows.map((row) => (
                  <TableRow
                    key={row.id}
                    data-state={row.getIsSelected() && "selected"}
                  >
                    {row.getVisibleCells().map((cell) => (
                      <TableCell key={cell.id}>
                        {flexRender(
                          cell.column.columnDef.cell,
                          cell.getContext()
                        )}
                      </TableCell>
                    ))}
                  </TableRow>
                ))
              ) : (
                <TableRow>
                  <TableCell
                    colSpan={columns.length}
                    className="h-24 text-center text-muted-foreground"
                  >
                    No stations match your search.
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>

          {/* Pagination */}
          {table.getPageCount() > 1 && (
            <>
              <Separator />
              <div className="flex items-center justify-between px-4 py-3 text-sm text-muted-foreground">
                <div>
                  Showing{" "}
                  <strong className="text-foreground">
                    {table.getState().pagination.pageIndex *
                      table.getState().pagination.pageSize +
                      1}
                  </strong>{" "}
                  to{" "}
                  <strong className="text-foreground">
                    {Math.min(
                      (table.getState().pagination.pageIndex + 1) *
                        table.getState().pagination.pageSize,
                      filteredStations.length
                    )}
                  </strong>{" "}
                  of{" "}
                  <strong className="text-foreground">
                    {filteredStations.length}
                  </strong>{" "}
                  stations
                </div>
                <div className="flex gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => table.previousPage()}
                    disabled={!table.getCanPreviousPage()}
                  >
                    Previous
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => table.nextPage()}
                    disabled={!table.getCanNextPage()}
                  >
                    Next
                  </Button>
                </div>
              </div>
            </>
          )}
        </CardContent>
      </Card>

      {/* ── Confirmation Dialog ────────────────────────────────────────── */}
      <AlertDialog open={showConfirmDialog} onOpenChange={setShowConfirmDialog}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Confirm Price Changes</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-4">
                <p>
                  You are about to deploy new prices to{" "}
                  <strong className="text-foreground">
                    {selectedStationIds.length}
                  </strong>{" "}
                  station(s).
                </p>
                <div className="space-y-2">
                  {Object.entries(pricesPayload).map(([type, price]) => (
                    <div key={type} className="flex justify-between text-sm">
                      <span className="text-muted-foreground">
                        {FUEL_LABELS[type]}
                      </span>
                      <span className="font-mono font-bold text-foreground">
                        ₦{price.toFixed(2)}/L
                      </span>
                    </div>
                  ))}
                </div>
                <Separator />
                {effectiveDateTime ? (
                  <p className="text-sm">
                    These prices will take effect on{" "}
                    <strong className="text-foreground">
                      {format(new Date(effectiveDateTime), "PPP 'at' p")}
                    </strong>
                    .
                  </p>
                ) : (
                  <p className="text-sm">
                    These prices will take effect{" "}
                    <strong className="text-foreground">immediately</strong>.
                  </p>
                )}
                <p className="text-xs text-muted-foreground bg-muted/40 p-2.5 rounded-md border">
                  Station managers using the mobile app at the selected station(s) will receive an instant notification.
                </p>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isSubmitting}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault()
                handleConfirmSave()
              }}
              disabled={isSubmitting}
              className="gap-2"
            >
              {isSubmitting ? (
                <>
                  <SpinnerEllipsis />
                  <span>Deploying...</span>
                </>
              ) : (
                "Confirm Deployment"
              )}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
