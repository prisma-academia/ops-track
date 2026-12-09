"use client"

import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import {
    Combobox,
    ComboboxContent,
    ComboboxEmpty,
    ComboboxInput,
    ComboboxItem,
    ComboboxList,
} from "@/components/ui/combobox"
import {
    Map,
    MapControls,
    MapMarker,
    MarkerContent,
    MarkerTooltip,
    type MapRef,
    type MapViewport,
} from "@/components/ui/map"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  FuelStationIcon,
  MapsLocation01Icon,
  TankerTruckIcon,
  Wallet01Icon,
  AlertCircleIcon,
} from "@hugeicons/core-free-icons"
import { cn, formatShortCurrency } from "@/lib/utils"
import Image from "next/image"
import Link from "next/link"
import { useEffect, useMemo, useRef, useState } from "react"

export interface StationMapStation {
  id: string
  name: string
  code: string
  location: string | null
  ward: string | null
  lga: string | null
  state: string | null
  latitude: number | null
  longitude: number | null
  imageUrl?: string | null
  tanks: { productType: string; currentLiters: number; capacity: number }[]
  lastWaybill: {
    number: string
    productType: string
    liters: number
    dispatchedAt: string
  } | null
  ledgerBalance: number
}

function hasCoordinates(
  station: StationMapStation
): station is StationMapStation & { latitude: number; longitude: number } {
  return (
    station.latitude !== null &&
    station.longitude !== null &&
    Number.isFinite(station.latitude) &&
    Number.isFinite(station.longitude) &&
    station.latitude >= -90 &&
    station.latitude <= 90 &&
    station.longitude >= -180 &&
    station.longitude <= 180
  )
}

type Health = "healthy" | "low" | "critical" | "empty"

const HEALTH_STYLES: Record<
  Health,
  { label: string; dot: string; text: string; bar: string; ring: string }
> = {
  healthy: { label: "Healthy", dot: "bg-emerald-500", text: "text-emerald-600 dark:text-emerald-400", bar: "bg-emerald-500", ring: "ring-emerald-500/30" },
  low: { label: "Low stock", dot: "bg-amber-500", text: "text-amber-600 dark:text-amber-400", bar: "bg-amber-500", ring: "ring-amber-500/30" },
  critical: { label: "Critical", dot: "bg-red-500", text: "text-red-600 dark:text-red-400", bar: "bg-red-500", ring: "ring-red-500/30" },
  empty: { label: "No tanks", dot: "bg-slate-400", text: "text-muted-foreground", bar: "bg-slate-400", ring: "ring-slate-400/30" },
}

function healthOf(pct: number | null): Health {
  if (pct === null) return "empty"
  if (pct < 15) return "critical"
  if (pct < 35) return "low"
  return "healthy"
}

function stockOf(station: StationMapStation) {
  const liters = station.tanks.reduce((s, t) => s + t.currentLiters, 0)
  const capacity = station.tanks.reduce((s, t) => s + t.capacity, 0)
  const pct = capacity > 0 ? Math.max(0, Math.min(100, (liters / capacity) * 100)) : null
  return { liters, capacity, pct, health: healthOf(pct) }
}

const naira = (v: number) =>
  `₦${v.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

const litres = (v: number) => v.toLocaleString(undefined, { maximumFractionDigits: 0 })

function SummaryTile({
  icon,
  label,
  value,
  hint,
  tone,
}: {
  icon: React.ComponentProps<typeof HugeiconsIcon>["icon"]
  label: string
  value: string
  hint?: string
  tone: string
}) {
  return (
    <div className="flex items-center gap-3 rounded-2xl border border-border/60 bg-card p-4 shadow-xs">
      <div className={cn("flex size-11 shrink-0 items-center justify-center rounded-xl ring-1", tone)}>
        <HugeiconsIcon icon={icon} size={22} strokeWidth={1.8} />
      </div>
      <div className="min-w-0">
        <p className="text-xs font-medium text-muted-foreground">{label}</p>
        <p className="truncate text-xl font-semibold leading-tight tracking-tight tabular-nums">{value}</p>
        {hint && <p className="truncate text-[11px] text-muted-foreground">{hint}</p>}
      </div>
    </div>
  )
}

function StockBar({ pct, health }: { pct: number | null; health: Health }) {
  return (
    <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
      <div
        className={cn("h-full rounded-full transition-all duration-500", HEALTH_STYLES[health].bar)}
        style={{ width: `${pct ?? 0}%` }}
      />
    </div>
  )
}

export default function StationLocationsMap({
  stations,
}: {
  stations: StationMapStation[]
}) {
  const locatedStations = stations.filter(hasCoordinates)
  const defaultCenter: [number, number] = [8.6753, 9.082]
  const center: [number, number] = locatedStations.length === 1
    ? [locatedStations[0].longitude, locatedStations[0].latitude]
    : defaultCenter
  const bounds = locatedStations.length > 1
    ? [
        [
          Math.min(...locatedStations.map((station) => station.longitude)),
          Math.min(...locatedStations.map((station) => station.latitude)),
        ],
        [
          Math.max(...locatedStations.map((station) => station.longitude)),
          Math.max(...locatedStations.map((station) => station.latitude)),
        ],
      ] as [[number, number], [number, number]]
    : undefined

  const mapRef = useRef<MapRef>(null)
  const [selectedStation, setSelectedStation] = useState<StationMapStation | null>(stations[0] ?? null)
  const selectedStationId = selectedStation?.id ?? null
  const [is3d, setIs3d] = useState(false)
  const [userLocation, setUserLocation] = useState<[number, number] | null>(null)
  const [viewport, setViewport] = useState<MapViewport>({
    center,
    zoom: locatedStations.length === 1 ? 12 : 5,
    bearing: 0,
    pitch: 0,
  })

  function focusStation(station: StationMapStation) {
    setSelectedStation(station)
    if (hasCoordinates(station)) {
      setViewport((current) => ({
        ...current,
        center: [station.longitude, station.latitude],
        zoom: 12,
      }))
    }
  }

  useEffect(() => {
    mapRef.current?.easeTo({ pitch: is3d ? 60 : 0, duration: 600 })
  }, [is3d])

  // Fleet-wide summary
  const summary = useMemo(() => {
    const stocks = stations.map((s) => stockOf(s))
    const totalLiters = stocks.reduce((s, x) => s + x.liters, 0)
    const totalCapacity = stocks.reduce((s, x) => s + x.capacity, 0)
    const attention = stocks.filter((x) => x.health === "low" || x.health === "critical").length
    const net = stations.reduce((s, x) => s + x.ledgerBalance, 0)
    const owing = stations.filter((x) => x.ledgerBalance < 0).length
    return {
      totalLiters,
      totalCapacity,
      fillPct: totalCapacity > 0 ? (totalLiters / totalCapacity) * 100 : 0,
      attention,
      net,
      owing,
    }
  }, [stations])

  const selectedStock = selectedStation ? stockOf(selectedStation) : null
  const productStorage = selectedStation?.tanks.reduce<Record<string, { liters: number; capacity: number }>>(
    (totals, tank) => {
      totals[tank.productType] ??= { liters: 0, capacity: 0 }
      totals[tank.productType].liters += tank.currentLiters
      totals[tank.productType].capacity += tank.capacity
      return totals
    },
    {}
  ) ?? {}

  const addressLine = selectedStation
    ? [selectedStation.location, selectedStation.ward, selectedStation.lga, selectedStation.state]
        .filter(Boolean)
        .join(", ")
    : ""

  const missing = stations.length - locatedStations.length

  return (
    <div className="space-y-5">
      {/* Summary */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <SummaryTile
          icon={FuelStationIcon}
          label="Stations on map"
          value={`${locatedStations.length} / ${stations.length}`}
          hint={missing > 0 ? `${missing} missing coordinates` : "All stations located"}
          tone="bg-sky-500/10 text-sky-500 ring-sky-500/20"
        />
        <SummaryTile
          icon={TankerTruckIcon}
          label="Fuel in stock"
          value={`${litres(summary.totalLiters)} L`}
          hint={`${summary.fillPct.toFixed(0)}% of ${litres(summary.totalCapacity)} L capacity`}
          tone="bg-emerald-500/10 text-emerald-500 ring-emerald-500/20"
        />
        <SummaryTile
          icon={AlertCircleIcon}
          label="Need attention"
          value={String(summary.attention)}
          hint={summary.attention ? "Low or critical stock levels" : "All stock levels healthy"}
          tone="bg-amber-500/10 text-amber-500 ring-amber-500/20"
        />
        <SummaryTile
          icon={Wallet01Icon}
          label="Net ledger balance"
          value={formatShortCurrency(summary.net)}
          hint={summary.owing ? `${summary.owing} station${summary.owing > 1 ? "s" : ""} in deficit` : "No deficits"}
          tone={
            summary.net < 0
              ? "bg-red-500/10 text-red-500 ring-red-500/20"
              : "bg-violet-500/10 text-violet-500 ring-violet-500/20"
          }
        />
      </div>

      <Card className="w-full overflow-hidden py-0 shadow-sm">
        <div className="grid min-h-[560px] grid-cols-1 items-stretch lg:grid-cols-[minmax(0,1fr)_23rem]">
          <div className="relative h-[420px] min-w-0 w-full lg:h-auto lg:min-h-[560px]">
            <Map
              ref={mapRef}
              viewport={viewport}
              onViewportChange={setViewport}
              bounds={bounds}
              fitBoundsOptions={{ padding: 72, maxZoom: 12 }}
              styles={is3d ? {
                light: "https://tiles.openfreemap.org/styles/liberty",
                dark: "https://tiles.openfreemap.org/styles/liberty",
              } : undefined}
              className="h-full w-full min-h-full"
            >
              <MapControls
                position="bottom-right"
                showCompass
                showLocate
                showFullscreen
                onLocate={({ longitude, latitude }) => {
                  setUserLocation([longitude, latitude])
                  setViewport((current) => ({
                    ...current,
                    center: [longitude, latitude],
                    zoom: 14,
                  }))
                }}
              />
              {locatedStations.map((station) => {
                const stock = stockOf(station)
                const styles = HEALTH_STYLES[stock.health]
                const isSelected = selectedStationId === station.id
                return (
                  <MapMarker
                    key={station.id}
                    longitude={station.longitude}
                    latitude={station.latitude}
                    anchor="bottom"
                    onClick={() => focusStation(station)}
                  >
                    <MarkerContent>
                      <div className="relative flex flex-col items-center">
                        {isSelected && (
                          <span className={cn("absolute top-0 size-11 animate-ping rounded-full opacity-40", styles.dot)} />
                        )}
                        <div
                          className={cn(
                            "relative grid size-11 place-items-center rounded-full border-[3px] border-white bg-background shadow-lg transition-transform dark:border-zinc-800",
                            isSelected ? cn("scale-110 ring-4", styles.ring) : "hover:scale-105",
                          )}
                        >
                          <Image
                            src="/assets/icons/gps.png"
                            alt=""
                            width={500}
                            height={300}
                            className="h-7 w-7 object-contain"
                          />
                          <span
                            className={cn(
                              "absolute -right-0.5 -top-0.5 size-3.5 rounded-full border-2 border-white dark:border-zinc-800",
                              styles.dot,
                            )}
                          />
                        </div>
                        <span className="h-2 w-0.5 rounded-b bg-white/90 shadow dark:bg-zinc-700" />
                      </div>
                    </MarkerContent>
                    <MarkerTooltip
                      offset={20}
                      className="w-64 rounded-xl border border-border bg-card p-3 text-card-foreground shadow-xl"
                    >
                      <div className="mb-2.5 grid h-28 place-items-center overflow-hidden rounded-lg border border-border bg-muted">
                        {station.imageUrl ? (
                          <img src={station.imageUrl} alt={station.name} className="h-full w-full object-cover" />
                        ) : (
                          <Image
                            src="/assets/icons/gps.png"
                            alt="Station location placeholder"
                            width={500}
                            height={300}
                            className="h-16 w-16 object-contain"
                          />
                        )}
                      </div>
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="truncate text-sm font-semibold">{station.name}</p>
                          <p className="text-xs text-muted-foreground">{station.code}</p>
                        </div>
                        <span className={cn("shrink-0 text-[11px] font-semibold", styles.text)}>{styles.label}</span>
                      </div>
                      <div className="mt-2.5 space-y-1">
                        <StockBar pct={stock.pct} health={stock.health} />
                        <p className="text-[11px] text-muted-foreground tabular-nums">
                          {litres(stock.liters)} L
                          {stock.pct !== null ? ` · ${stock.pct.toFixed(0)}% full` : ""}
                        </p>
                      </div>
                    </MarkerTooltip>
                  </MapMarker>
                )
              })}
              {userLocation && (
                <MapMarker longitude={userLocation[0]} latitude={userLocation[1]} anchor="center">
                  <MarkerContent>
                    <div className="grid size-5 place-items-center rounded-full border-2 border-white bg-sky-600 shadow-lg ring-4 ring-sky-500/25">
                      <span className="size-1.5 rounded-full bg-white" />
                    </div>
                  </MarkerContent>
                  <MarkerTooltip>Your current location</MarkerTooltip>
                </MapMarker>
              )}
            </Map>

            {/* Search */}
            <div className="absolute left-3 top-3 z-10 w-[min(22rem,calc(100%-9rem))]">
              <Combobox
                items={stations}
                value={selectedStation}
                onValueChange={(station) => {
                  if (station) focusStation(station)
                }}
                isItemEqualToValue={(a: StationMapStation, b: StationMapStation) => a?.id === b?.id}
                itemToStringValue={(station: StationMapStation) => station?.id ?? ""}
                itemToStringLabel={(station: StationMapStation) =>
                  station ? `${station.name} (${station.code})` : ""
                }
              >
                <ComboboxInput
                  placeholder="Search stations..."
                  aria-label="Search stations"
                  showTrigger={false}
                  className="h-11 rounded-full border-border bg-background/95 shadow-lg backdrop-blur"
                />
                <ComboboxContent className="w-full">
                  <ComboboxEmpty>No stations found.</ComboboxEmpty>
                  <ComboboxList>
                    {(station: StationMapStation) => (
                      <ComboboxItem key={station.id} value={station}>
                        <span className="min-w-0">
                          <span className="block truncate font-medium">{station.name}</span>
                          <span className="block truncate text-xs text-muted-foreground">
                            {[station.code, station.lga, station.state].filter(Boolean).join(" · ")}
                          </span>
                        </span>
                      </ComboboxItem>
                    )}
                  </ComboboxList>
                </ComboboxContent>
              </Combobox>
            </div>

            {/* 2D / 3D */}
            <div className="absolute right-3 top-3 z-10 inline-flex rounded-full border border-border bg-background/95 p-1 shadow-lg backdrop-blur">
              {([false, true] as const).map((mode) => (
                <button
                  key={String(mode)}
                  type="button"
                  aria-pressed={is3d === mode}
                  onClick={() => setIs3d(mode)}
                  className={cn(
                    "rounded-full px-3.5 py-1.5 text-xs font-bold transition-colors",
                    is3d === mode
                      ? "bg-primary text-primary-foreground shadow-sm"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {mode ? "3D" : "2D"}
                </button>
              ))}
            </div>

            {/* Legend */}
            <div className="absolute bottom-3 left-3 z-10 flex items-center gap-3 rounded-full border border-border bg-background/95 px-3.5 py-2 text-[11px] font-medium shadow-lg backdrop-blur">
              {(["healthy", "low", "critical"] as const).map((h) => (
                <span key={h} className="flex items-center gap-1.5">
                  <span className={cn("size-2.5 rounded-full", HEALTH_STYLES[h].dot)} />
                  {HEALTH_STYLES[h].label}
                </span>
              ))}
            </div>

            {locatedStations.length === 0 && (
              <div className="pointer-events-none absolute inset-0 z-[1000] flex items-center justify-center p-4">
                <div className="rounded-lg border border-border bg-card/95 px-5 py-4 text-center shadow-md">
                  <p className="text-sm font-medium">No station coordinates available</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Add latitude and longitude to a station to place it on the map.
                  </p>
                </div>
              </div>
            )}
          </div>

          {/* Side panel */}
          <aside className="flex min-h-[300px] flex-col border-t border-border bg-muted/10 lg:max-h-[560px] lg:border-l lg:border-t-0">
            {selectedStation && selectedStock ? (
              <>
                <div className="min-h-0 flex-1 overflow-y-auto p-4">
                  <div className="relative mb-4 h-36 w-full overflow-hidden rounded-2xl border border-border bg-muted">
                    {selectedStation.imageUrl ? (
                      <img src={selectedStation.imageUrl} alt={selectedStation.name} className="h-full w-full object-cover" />
                    ) : (
                      <div className="grid h-full w-full place-items-center bg-muted/60">
                        <Image
                          src="/assets/icons/gps.png"
                          alt="Station placeholder"
                          width={500}
                          height={300}
                          className="size-14 object-contain opacity-60"
                        />
                      </div>
                    )}
                    <div className="absolute inset-x-0 bottom-0 flex items-end justify-between gap-2 bg-gradient-to-t from-black/70 to-transparent p-3 pt-8">
                      <div className="min-w-0 text-white">
                        <p className="truncate text-base font-semibold leading-tight">{selectedStation.name}</p>
                        <p className="text-[11px] opacity-80">{selectedStation.code}</p>
                      </div>
                      <Badge
                        className={cn(
                          "shrink-0 border-0 bg-white/90 text-[11px] font-semibold dark:bg-zinc-900/90",
                          HEALTH_STYLES[selectedStock.health].text,
                        )}
                      >
                        <span className={cn("mr-1.5 size-1.5 rounded-full", HEALTH_STYLES[selectedStock.health].dot)} />
                        {HEALTH_STYLES[selectedStock.health].label}
                      </Badge>
                    </div>
                  </div>

                  <p className="text-xs text-muted-foreground">{addressLine || "No address recorded"}</p>

                  <section className="mt-4 rounded-2xl border border-border/60 bg-card p-3.5">
                    <div className="flex items-baseline justify-between">
                      <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Total stock</h3>
                      <span className="text-xs font-semibold tabular-nums">
                        {selectedStock.pct !== null ? `${selectedStock.pct.toFixed(0)}%` : "-"}
                      </span>
                    </div>
                    <p className="mt-1 text-lg font-semibold tabular-nums">
                      {litres(selectedStock.liters)} L
                      <span className="text-xs font-normal text-muted-foreground">
                        {" "}/ {litres(selectedStock.capacity)} L
                      </span>
                    </p>
                    <div className="mt-2.5 space-y-3">
                      {(["PMS", "AGO", "DPK", "LPG"] as const).map((product) => {
                        const stock = productStorage[product] ?? { liters: 0, capacity: 0 }
                        const pct = stock.capacity > 0 ? Math.min(100, (stock.liters / stock.capacity) * 100) : null
                        return (
                          <div key={product} className="space-y-1">
                            <div className="flex items-center justify-between text-xs">
                              <span className="font-semibold">{product}</span>
                              <span className="text-muted-foreground tabular-nums">
                                {litres(stock.liters)} / {litres(stock.capacity)} L
                              </span>
                            </div>
                            <StockBar pct={pct} health={healthOf(pct)} />
                          </div>
                        )
                      })}
                    </div>
                  </section>

                  <section className="mt-3 grid grid-cols-2 gap-3">
                    <div className="rounded-2xl border border-border/60 bg-card p-3.5">
                      <h3 className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Ledger</h3>
                      <p
                        className={cn(
                          "mt-1 text-sm font-semibold tabular-nums",
                          selectedStation.ledgerBalance < 0 ? "text-destructive" : "text-foreground",
                        )}
                        title={naira(selectedStation.ledgerBalance)}
                      >
                        {formatShortCurrency(selectedStation.ledgerBalance)}
                      </p>
                    </div>
                    <div className="rounded-2xl border border-border/60 bg-card p-3.5">
                      <h3 className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Tanks</h3>
                      <p className="mt-1 text-sm font-semibold tabular-nums">{selectedStation.tanks.length}</p>
                    </div>
                  </section>

                  <section className="mt-3 rounded-2xl border border-border/60 bg-card p-3.5">
                    <h3 className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Last delivery</h3>
                    {selectedStation.lastWaybill ? (
                      <div className="mt-1.5 min-w-0">
                        <p className="truncate text-sm font-medium">{selectedStation.lastWaybill.number}</p>
                        <p className="text-xs text-muted-foreground tabular-nums">
                          {selectedStation.lastWaybill.liters.toLocaleString()} L {selectedStation.lastWaybill.productType} ·{" "}
                          {new Date(selectedStation.lastWaybill.dispatchedAt).toLocaleDateString()}
                        </p>
                      </div>
                    ) : (
                      <p className="mt-1.5 text-sm text-muted-foreground">No deliveries recorded.</p>
                    )}
                  </section>

                  <Button asChild size="sm" className="mt-4 w-full rounded-full font-bold">
                    <Link href={`/admin/station/stations/${selectedStation.id}`}>Open station record</Link>
                  </Button>
                </div>

                {/* Station list */}
                <div className="border-t border-border">
                  <p className="flex items-center gap-2 px-4 pb-1 pt-3 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                    <HugeiconsIcon icon={MapsLocation01Icon} size={14} strokeWidth={2} />
                    All stations ({stations.length})
                  </p>
                  <ul className="max-h-40 overflow-y-auto px-2 pb-2">
                    {stations.map((station) => {
                      const stock = stockOf(station)
                      const active = station.id === selectedStationId
                      return (
                        <li key={station.id}>
                          <button
                            type="button"
                            onClick={() => focusStation(station)}
                            className={cn(
                              "flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left transition-colors hover:bg-muted",
                              active && "bg-muted",
                            )}
                          >
                            <span className={cn("size-2.5 shrink-0 rounded-full", HEALTH_STYLES[stock.health].dot)} />
                            <span className="min-w-0 flex-1 truncate text-sm font-medium">{station.name}</span>
                            <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                              {stock.pct !== null ? `${stock.pct.toFixed(0)}%` : "-"}
                            </span>
                          </button>
                        </li>
                      )
                    })}
                  </ul>
                </div>
              </>
            ) : (
              <p className="p-6 text-center text-sm text-muted-foreground">No stations available.</p>
            )}
          </aside>
        </div>
      </Card>
    </div>
  )
}
