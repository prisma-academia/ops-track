"use client"

import { useMemo, useState } from "react"
import Link from "next/link"
import { formatDistanceToNow } from "date-fns"
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  MapPinOff,
  Search,
  X,
  Route as RouteIcon,
  Truck,
  Warehouse,
} from "lucide-react"
import { Card } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import {
  Map,
  MapControls,
  MapMarker,
  MarkerContent,
  MarkerTooltip,
  type MapViewport,
} from "@/components/ui/map"
import type { FleetMapTruck } from "../_data/fleet-map"

type Filter = "IN_TRANSIT" | "ALL" | "COMPLETED" | "LOSS"

const FILTERS: { key: Filter; label: string }[] = [
  { key: "IN_TRANSIT", label: "On the road" },
  { key: "COMPLETED", label: "Completed" },
  { key: "LOSS", label: "Loss" },
  { key: "ALL", label: "All" },
]

const STATUS_STYLE: Record<string, { label: string; color: string; dot: string; text: string }> = {
  IN_TRANSIT: { label: "In transit", color: "#0ea5e9", dot: "bg-sky-500", text: "text-sky-600 dark:text-sky-400" },
  COMPLETED: { label: "Completed", color: "#10b981", dot: "bg-emerald-500", text: "text-emerald-600 dark:text-emerald-400" },
  LOSS: { label: "Loss", color: "#ef4444", dot: "bg-rose-500", text: "text-rose-600 dark:text-rose-400" },
  CANCELLED: { label: "Cancelled", color: "#a8a29e", dot: "bg-stone-400", text: "text-muted-foreground" },
}

const DEFAULT_CENTER: [number, number] = [8.6753, 9.082]

const fmtL = (v: number) =>
  `${v >= 1000 ? (v / 1000).toFixed(v >= 10000 ? 0 : 1).replace(/\.0$/, "") + "k" : Math.round(v).toLocaleString()} L`

const valid = (lat: number | null, lng: number | null) =>
  lat !== null && lng !== null && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180

/** Route as [lng, lat] pairs: origin depot then every stop that has coordinates. */
function routeOf(t: FleetMapTruck): [number, number][] {
  const pts: [number, number][] = []
  if (valid(t.origin.latitude, t.origin.longitude)) pts.push([t.origin.longitude!, t.origin.latitude!])
  for (const s of t.stops) if (valid(s.latitude, s.longitude)) pts.push([s.longitude!, s.latitude!])
  return pts
}

/** Point at `fraction` (0..1) along a [lng, lat] polyline. */
function pointAlong(pts: [number, number][], fraction: number): [number, number] {
  const segs = pts.slice(1).map((p, i) => Math.hypot(p[0] - pts[i][0], p[1] - pts[i][1]))
  const total = segs.reduce((a, b) => a + b, 0)
  if (total === 0) return pts[0]
  let remaining = Math.min(1, Math.max(0, fraction)) * total
  for (let i = 0; i < segs.length; i++) {
    if (remaining <= segs[i]) {
      const f = segs[i] === 0 ? 0 : remaining / segs[i]
      return [pts[i][0] + (pts[i + 1][0] - pts[i][0]) * f, pts[i][1] + (pts[i + 1][1] - pts[i][1]) * f]
    }
    remaining -= segs[i]
  }
  return pts[pts.length - 1]
}

const PILLS = 16

/** Segmented pill bar (1 pill = 1/16 of the load received). */
function ProgressBar({ value, color }: { value: number; color: string }) {
  const filled = Math.round(value * PILLS)
  return (
    <div
      className="flex items-center gap-1"
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(value * 100)}
    >
      {Array.from({ length: PILLS }).map((_, i) => (
        <span
          key={i}
          className={cn("h-2 flex-1 rounded-full transition-colors duration-300", i >= filled && "bg-muted")}
          style={i < filled ? { backgroundColor: color } : undefined}
        />
      ))}
    </div>
  )
}

export default function FleetTrucksMap({ trucks }: { trucks: FleetMapTruck[] }) {
  const [filter, setFilter] = useState<Filter>("IN_TRANSIT")
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [query, setQuery] = useState("")

  const counts = useMemo(() => {
    const c: Record<string, number> = { ALL: trucks.length }
    for (const t of trucks) c[t.status] = (c[t.status] ?? 0) + 1
    return c
  }, [trucks])

  const onRoad = useMemo(() => trucks.filter((t) => t.status === "IN_TRANSIT"), [trucks])
  const volumeOnRoad = onRoad.reduce((s, t) => s + t.litersCarried, 0)
  const deliveredOnRoad = onRoad.reduce((s, t) => s + t.litersDelivered, 0)
  const avgProgress = onRoad.length ? onRoad.reduce((s, t) => s + t.progress, 0) / onRoad.length : 0
  const totalLost = trucks.reduce((s, t) => s + t.litersLost, 0)

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase()
    return trucks
      .filter((t) => filter === "ALL" || t.status === filter)
      .filter(
        (t) =>
          !q ||
          [t.label, t.transporter, t.driver ?? "", t.destination, t.origin.name, ...t.stops.map((x) => x.name)]
            .join(" ")
            .toLowerCase()
            .includes(q),
      )
  }, [trucks, filter, query])
  const selected = visible.find((t) => t.id === selectedId) ?? null
  const mapped = visible.filter((t) => routeOf(t).length >= 2)

  const depots = useMemo(() => {
    const seen = new globalThis.Map<string, { name: string; lng: number; lat: number }>()
    for (const t of visible) {
      if (valid(t.origin.latitude, t.origin.longitude)) {
        seen.set(t.origin.name, { name: t.origin.name, lng: t.origin.longitude!, lat: t.origin.latitude! })
      }
    }
    return [...seen.values()]
  }, [visible])

  const bounds = useMemo(() => {
    const all = (selected ? [selected] : mapped).flatMap(routeOf)
    for (const d of depots) all.push([d.lng, d.lat])
    if (all.length < 2) return undefined
    return [
      [Math.min(...all.map((p) => p[0])), Math.min(...all.map((p) => p[1]))],
      [Math.max(...all.map((p) => p[0])), Math.max(...all.map((p) => p[1]))],
    ] as [[number, number], [number, number]]
  }, [selected, mapped, depots])

  const [viewport, setViewport] = useState<MapViewport>({
    center: DEFAULT_CENTER,
    zoom: 5,
    bearing: 0,
    pitch: 0,
  })

  const [panelOpen, setPanelOpen] = useState(true)
  const attention = trucks.filter((t) => t.status === "LOSS")

  return (
    <div className="space-y-3">
      <Card className="relative w-full overflow-hidden py-0 shadow-sm">
        <div className="lg:relative lg:h-[680px]">
          {/* Map */}
          <div className="relative h-[440px] w-full lg:absolute lg:inset-0 lg:h-full">
            <Map
              viewport={viewport}
              onViewportChange={setViewport}
              bounds={bounds}
              fitBoundsOptions={{
                padding: { top: 72, bottom: 72, right: 72, left: panelOpen ? 400 : 72 },
                maxZoom: 11,
              }}
              className="h-full w-full min-h-full"
            >
              <MapControls position="bottom-right" showCompass showFullscreen />
              {depots.map((d) => {
                const parked = visible.filter((t) => t.origin.name === d.name && t.status !== "IN_TRANSIT").length
                return (
                  <MapMarker key={d.name} longitude={d.lng} latitude={d.lat} anchor="bottom">
                    <MarkerContent>
                      <div className="flex flex-col items-center gap-1">
                        <div className="grid size-9 place-items-center rounded-full border-2 border-white bg-foreground text-background shadow-md">
                          <Warehouse className="size-4" />
                        </div>
                        <span className="rounded-full bg-background/90 px-2 py-0.5 text-[10px] font-semibold shadow-sm backdrop-blur">
                          {d.name}
                          {parked > 0 ? ` · ${parked} parked` : ""}
                        </span>
                      </div>
                    </MarkerContent>
                  </MapMarker>
                )
              })}
              {mapped.map((t) => {
                const color = STATUS_STYLE[t.status]?.color ?? "#0ea5e9"
                const active = selectedId === t.id
                const dim = selectedId !== null && !active
                const pos = pointAlong(routeOf(t), t.progress)
                return (
                  <MapMarker key={t.id} longitude={pos[0]} latitude={pos[1]} anchor="center">
                    <MarkerContent>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedId(t.id)
                          setPanelOpen(true)
                        }}
                        className={cn(
                          "flex items-center gap-1.5 rounded-full border-2 bg-background/95 py-1 pl-1.5 pr-3 text-xs font-bold shadow-lg backdrop-blur transition-transform hover:scale-105",
                          active && "scale-105 ring-4 ring-primary/30",
                          dim && "opacity-50",
                        )}
                        style={{ borderColor: color }}
                        aria-label={`Select ${t.label}`}
                      >
                        <img src="/assets/icons/gas-truck.png" alt="" className="size-5 object-contain" />
                        <span className="max-w-[7rem] truncate">{t.label}</span>
                      </button>
                    </MarkerContent>
                    <MarkerTooltip className="rounded-lg border border-border bg-card p-2.5 text-card-foreground shadow-md">
                      <p className="text-xs font-semibold">{t.label}</p>
                      <p className="text-[11px] text-muted-foreground">
                        {Math.round(t.progress * 100)}% received · {t.destination}
                      </p>
                    </MarkerTooltip>
                  </MapMarker>
                )
              })}
            </Map>

            {!panelOpen ? (
              <Button
                type="button"
                size="sm"
                variant="secondary"
                className="absolute left-3 top-3 hidden gap-1.5 rounded-full shadow-md lg:inline-flex"
                onClick={() => setPanelOpen(true)}
              >
                <Truck className="size-4" /> Fleet panel
              </Button>
            ) : null}

            {mapped.length === 0 ? (
              <div className="pointer-events-none absolute inset-0 z-10 grid place-items-center p-4">
                <div className="rounded-lg border border-border bg-card/95 px-5 py-4 text-center shadow-md">
                  <p className="text-sm font-medium">Nothing to plot yet</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Routes appear when the source depot and destination stations have coordinates.
                  </p>
                </div>
              </div>
            ) : null}
          </div>

          {/* Floating fleet panel */}
          {panelOpen ? (
            <aside className="relative flex max-h-[640px] min-h-[300px] flex-col overflow-hidden border-t border-border bg-background lg:absolute lg:bottom-3 lg:left-3 lg:top-3 lg:max-h-none lg:w-[22rem] lg:rounded-2xl lg:border lg:bg-background/80 lg:shadow-xl lg:backdrop-blur-xl">
              {selected ? (
              <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
                <button
                  type="button"
                  onClick={() => setSelectedId(null)}
                  className="text-xs font-medium text-muted-foreground hover:text-foreground"
                >
                  ← All trucks
                </button>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-lg font-semibold leading-tight">{selected.label}</p>
                    <p className="truncate text-xs text-muted-foreground">
                      {selected.transporter}
                      {selected.driver ? ` · ${selected.driver}` : ""}
                    </p>
                  </div>
                  <Badge variant="outline" className={cn("shrink-0 gap-1.5", STATUS_STYLE[selected.status]?.text)}>
                    <span className={cn("size-1.5 rounded-full", STATUS_STYLE[selected.status]?.dot)} />
                    {STATUS_STYLE[selected.status]?.label}
                  </Badge>
                </div>

                <section className="rounded-2xl border border-border/60 bg-card p-3.5">
                  <div className="mb-2 flex items-baseline justify-between">
                    <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Delivery progress</p>
                    <p className="text-2xl font-semibold tabular-nums">{Math.round(selected.progress * 100)}%</p>
                  </div>
                  <ProgressBar value={selected.progress} color={STATUS_STYLE[selected.status]?.color ?? "#0ea5e9"} />
                  <div className="mt-3 grid grid-cols-3 gap-2 text-center">
                    {[
                      ["Loaded", fmtL(selected.litersCarried)],
                      ["Received", fmtL(selected.litersDelivered)],
                      ["Lost", fmtL(selected.litersLost)],
                    ].map(([k, v]) => (
                      <div key={k} className="rounded-xl bg-muted/50 px-2 py-2">
                        <p className="text-[10px] uppercase tracking-wide text-muted-foreground">{k}</p>
                        <p className="text-sm font-semibold tabular-nums">{v}</p>
                      </div>
                    ))}
                  </div>
                  <p className="mt-3 text-[11px] text-muted-foreground">
                    Dispatched {formatDistanceToNow(new Date(selected.dispatchedAt), { addSuffix: true })}
                    {selected.productType ? ` · ${selected.productType}` : ""}
                  </p>
                </section>

                <section className="rounded-2xl border border-border/60 bg-card p-3.5">
                  <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    <RouteIcon className="size-3.5" /> Route
                  </p>
                  <ol className="space-y-2.5">
                    <li className="flex items-center gap-2.5 text-sm">
                      <Warehouse className="size-4 text-amber-500" />
                      <span className="min-w-0 flex-1 truncate font-medium">{selected.origin.name}</span>
                      <span className="text-[11px] text-muted-foreground">Origin</span>
                    </li>
                    {selected.stops.length === 0 ? (
                      <li className="text-xs text-muted-foreground">No destinations allocated yet.</li>
                    ) : (
                      selected.stops.map((s) => {
                        const done = s.litersReceived !== null
                        return (
                          <li key={s.id} className="flex items-center gap-2.5 text-sm">
                            {done ? (
                              <CheckCircle2 className="size-4 text-emerald-500" />
                            ) : (
                              <span className="size-4 rounded-full border-2 border-dashed border-muted-foreground/60" />
                            )}
                            <span className="min-w-0 flex-1 truncate font-medium">{s.name}</span>
                            <span className="text-xs tabular-nums text-muted-foreground">
                              {done ? fmtL(s.litersReceived ?? 0) : `${fmtL(s.litersDespatched)} due`}
                            </span>
                          </li>
                        )
                      })
                    )}
                  </ol>
                  {routeOf(selected).length < 2 ? (
                    <p className="mt-3 flex items-center gap-1.5 text-[11px] text-muted-foreground">
                      <MapPinOff className="size-3.5" /> Not on the map: missing depot or station coordinates.
                    </p>
                  ) : null}
                </section>

                <Button asChild size="sm" className="w-full rounded-full font-bold">
                  <Link href={`/admin/transports/${selected.id}`}>
                    Open transport <ArrowUpRight className="size-4" />
                  </Link>
                </Button>
              </div>
              ) : (
                <div className="flex min-h-0 flex-1 flex-col">
                  <div className="flex items-start justify-between gap-2 px-4 pb-2 pt-4">
                    <div>
                      <p className="text-base font-semibold leading-tight">Fleet</p>
                      <p className="text-xs text-muted-foreground">
                        {onRoad.length} truck{onRoad.length === 1 ? "" : "s"} on the road
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setPanelOpen(false)}
                      aria-label="Hide fleet panel"
                      className="hidden rounded-full p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground lg:block"
                    >
                      <X className="size-4" />
                    </button>
                  </div>

                  <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-3 pb-3">
                    <div className="relative">
                      <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                      <input
                        type="search"
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                        placeholder="Search truck, transporter, destination…"
                        aria-label="Search transports"
                        className="h-9 w-full rounded-full border border-border bg-background/70 pl-9 pr-8 text-sm outline-none placeholder:text-muted-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 [&::-webkit-search-cancel-button]:hidden"
                      />
                      {query ? (
                        <button
                          type="button"
                          onClick={() => setQuery("")}
                          aria-label="Clear search"
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                        >
                          <X className="size-4" />
                        </button>
                      ) : null}
                    </div>

                    {/* Last 7 days */}
                    <section className="rounded-2xl border border-border/60 bg-card/70">
                      <div className="flex items-center gap-4 p-3.5">
                        <div className="shrink-0 text-center">
                          <p className="text-3xl font-semibold tabular-nums leading-none">
                            {Math.round(avgProgress * 100)}%
                          </p>
                          <p className="mt-1 text-[11px] text-muted-foreground">received</p>
                        </div>
                        <ul className="min-w-0 flex-1 space-y-1.5 text-sm">
                          {["IN_TRANSIT", "COMPLETED", "LOSS", "CANCELLED"].map((k) => (
                            <li key={k} className="flex items-center gap-2">
                              <span className={cn("size-2 rounded-full", STATUS_STYLE[k].dot)} />
                              <span className="flex-1 truncate text-muted-foreground">{STATUS_STYLE[k].label}</span>
                              <span className="font-medium tabular-nums">{counts[k] ?? 0}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                      <div className="grid grid-cols-2 divide-x divide-border/60 border-t border-border/60 text-xs">
                        <div className="px-3.5 py-2.5">
                          <p className="text-muted-foreground">In transit</p>
                          <p className="text-sm font-semibold tabular-nums">{fmtL(volumeOnRoad)}</p>
                        </div>
                        <div className="px-3.5 py-2.5">
                          <p className="text-muted-foreground">Received</p>
                          <p className="text-sm font-semibold tabular-nums">{fmtL(deliveredOnRoad)}</p>
                        </div>
                      </div>
                    </section>

                    {/* Needs attention */}
                    <section className="rounded-2xl border border-border/60 bg-card/70">
                      <p className="flex items-center justify-between px-3.5 pt-3 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                        <span className="flex items-center gap-1.5">
                          <AlertTriangle className="size-3.5" /> Needs attention
                        </span>
                        <span className="tabular-nums">{fmtL(totalLost)} lost</span>
                      </p>
                      {attention.length === 0 ? (
                        <p className="px-3.5 pb-3 pt-2 text-sm text-muted-foreground">No transports flagged for loss.</p>
                      ) : (
                        <ul className="p-1.5">
                          {attention.slice(0, 4).map((t) => (
                            <li key={t.id}>
                              <button
                                type="button"
                                onClick={() => setSelectedId(t.id)}
                                className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm hover:bg-muted"
                              >
                                <span className="size-2 shrink-0 rounded-full bg-rose-500" />
                                <span className="min-w-0 flex-1 truncate font-medium">{t.label}</span>
                                <span className="text-xs tabular-nums text-muted-foreground">{fmtL(t.litersLost)}</span>
                              </button>
                            </li>
                          ))}
                        </ul>
                      )}
                    </section>

                    {/* Filters + list */}
                    <div className="flex flex-wrap gap-1.5">
                      {FILTERS.filter((f) => f.key === "ALL" || f.key === "IN_TRANSIT" || (counts[f.key] ?? 0) > 0).map((f) => (
                        <button
                          key={f.key}
                          type="button"
                          onClick={() => {
                            setFilter(f.key)
                            setSelectedId(null)
                          }}
                          className={cn(
                            "rounded-full border border-border bg-background/70 px-3 py-1 text-xs font-semibold transition-colors hover:bg-muted",
                            filter === f.key && "border-primary bg-primary text-primary-foreground hover:bg-primary",
                          )}
                        >
                          {f.label}
                          <span className="ml-1.5 tabular-nums opacity-80">
                            {f.key === "ALL" ? counts.ALL : (counts[f.key] ?? 0)}
                          </span>
                        </button>
                      ))}
                    </div>

                    {visible.length === 0 ? (
                      <p className="p-6 text-center text-sm text-muted-foreground">No transports match.</p>
                    ) : (
                      <ul className="space-y-1">
                        {visible.map((t) => {
                          const st = STATUS_STYLE[t.status]
                          return (
                            <li key={t.id}>
                              <button
                                type="button"
                                onClick={() => setSelectedId(t.id)}
                                className="w-full rounded-xl px-2.5 py-2.5 text-left transition-colors hover:bg-muted"
                              >
                                <div className="flex items-center gap-2">
                                  <img src="/assets/icons/gas-truck.png" alt="" className="size-6 shrink-0 object-contain" />
                                  <span className="min-w-0 flex-1 truncate text-sm font-semibold">{t.label}</span>
                                  <span className={cn("size-2 shrink-0 rounded-full", st?.dot)} title={st?.label} />
                                  <span className="text-xs tabular-nums text-muted-foreground">
                                    {Math.round(t.progress * 100)}%
                                  </span>
                                </div>
                                <p className="mb-1.5 mt-0.5 truncate pl-8 text-xs text-muted-foreground">
                                  {t.origin.name} → {t.destination}
                                </p>
                                <div className="pl-8">
                                  <ProgressBar value={t.progress} color={st?.color ?? "#0ea5e9"} />
                                </div>
                              </button>
                            </li>
                          )
                        })}
                      </ul>
                    )}
                  </div>
                </div>
              )}
            </aside>
          ) : null}
        </div>
      </Card>

      <p className="text-[11px] text-muted-foreground">
        Truck positions are estimated along the route from the share of the load already received. Live GPS is not tracked.
      </p>
    </div>
  )
}
