"use client"

import { useMemo, useState } from "react"
import { format } from "date-fns"
import { Bar, CartesianGrid, ComposedChart, Legend, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts"

import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import type { MarginImpact } from "@/lib/pricing/margin-impact"
import { formatNaira } from "../price-visuals"

type Props = { data: Pick<MarginImpact, "periods" | "simulator" | "windowDays"> }

const PRODUCTS = ["PMS", "AGO", "DPK", "LPG"] as const

function signed(n: number | null, unit: (v: number) => string) {
  if (n === null) return "—"
  if (n === 0) return "No change"
  return `${n > 0 ? "+" : "−"}${unit(Math.abs(n))}`
}

/**
 * PRC-003 (US-6.3): what each price did to margin and volume at this
 * station, and a what-if simulator for the next change.
 */
export function MarginImpactView({ data }: Props) {
  const available = PRODUCTS.filter((p) => data.periods.some((x) => x.productType === p))
  const [product, setProduct] = useState<(typeof PRODUCTS)[number] | null>(available[0] ?? null)
  const periods = useMemo(() => data.periods.filter((p) => p.productType === product), [data.periods, product])
  const chart = useMemo(
    () =>
      [...periods].reverse().map((p) => ({
        label: format(new Date(p.from), "d MMM"),
        price: p.pricePerLiter,
        marginPerLiter: p.marginPerLiter,
        litersPerDay: p.litersPerDay,
      })),
    [periods],
  )
  const sim = data.simulator.find((s) => s.productType === product) ?? null

  if (!available.length || !product) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Margin impact</CardTitle>
          <CardDescription>No prices in the last {data.windowDays} days yet.</CardDescription>
        </CardHeader>
      </Card>
    )
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
          <div>
            <CardTitle>Margin impact</CardTitle>
            <CardDescription>
              Each price, how long it ran, litres sold and margin per litre against the weighted-average landed cost. Last {data.windowDays} days.
            </CardDescription>
          </div>
          <div role="tablist" aria-label="Product" className="flex gap-1">
            {available.map((p) => (
              <button
                key={p}
                role="tab"
                aria-selected={p === product}
                onClick={() => setProduct(p)}
                className={`rounded-md border px-3 py-1 text-sm ${p === product ? "border-primary bg-primary/10 font-medium" : "border-border text-muted-foreground"}`}
              >
                {p}
              </button>
            ))}
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {chart.length > 1 ? (
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={chart} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="label" tick={{ fontSize: 12 }} />
                  <YAxis yAxisId="money" tick={{ fontSize: 12 }} width={56} />
                  <YAxis yAxisId="litres" orientation="right" tick={{ fontSize: 12 }} width={48} />
                  <Tooltip formatter={(v, name) => (name === "Litres a day" ? `${Number(v).toLocaleString()} L` : formatNaira(Number(v)))} />
                  <Legend />
                  <Bar yAxisId="litres" dataKey="litersPerDay" name="Litres a day" fill="var(--color-muted-foreground, #94a3b8)" opacity={0.35} isAnimationActive={false} />
                  <Line yAxisId="money" type="stepAfter" dataKey="price" name="Price / L" stroke="var(--color-primary, #e76a2f)" strokeWidth={2} dot={false} isAnimationActive={false} />
                  <Line yAxisId="money" type="stepAfter" dataKey="marginPerLiter" name="Margin / L" stroke="#10b981" strokeWidth={2} dot={false} connectNulls isAnimationActive={false} />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          ) : null}
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-muted-foreground">
                <tr>
                  <th className="py-2 pr-4">From</th>
                  <th className="py-2 pr-4 text-right">Price</th>
                  <th className="py-2 pr-4 text-right">Change</th>
                  <th className="py-2 pr-4 text-right">Days</th>
                  <th className="py-2 pr-4 text-right">L / day</th>
                  <th className="py-2 pr-4 text-right">Margin / L</th>
                  <th className="py-2 pr-4 text-right">Margin</th>
                  <th className="py-2">Approved by</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {periods.map((p) => (
                  <tr key={p.priceId}>
                    <td className="whitespace-nowrap py-2 pr-4">{format(new Date(p.from), "d MMM yyyy, HH:mm")}{p.to === null ? <Badge variant="secondary" className="ml-2">Now</Badge> : null}</td>
                    <td className="py-2 pr-4 text-right font-mono tabular-nums">{formatNaira(p.pricePerLiter)}</td>
                    <td className="py-2 pr-4 text-right font-mono tabular-nums">{p.delta ? signed(p.delta.price, formatNaira) : "—"}</td>
                    <td className="py-2 pr-4 text-right tabular-nums">{p.days}</td>
                    <td className="py-2 pr-4 text-right tabular-nums">
                      {p.litersPerDay.toLocaleString()}
                      {p.delta?.litersPerDayPct != null ? (
                        <span className={`ml-1 text-xs ${p.delta.litersPerDayPct < 0 ? "text-red-600" : "text-emerald-600"}`}>({p.delta.litersPerDayPct > 0 ? "+" : ""}{p.delta.litersPerDayPct}%)</span>
                      ) : null}
                    </td>
                    <td className="py-2 pr-4 text-right font-mono tabular-nums">
                      {p.marginPerLiter === null ? "—" : formatNaira(p.marginPerLiter)}
                      {p.delta?.marginPerLiter != null && p.delta.marginPerLiter !== 0 ? (
                        <span className={`ml-1 text-xs ${p.delta.marginPerLiter < 0 ? "text-red-600" : "text-emerald-600"}`}>({signed(p.delta.marginPerLiter, formatNaira)})</span>
                      ) : null}
                    </td>
                    <td className="py-2 pr-4 text-right font-mono tabular-nums">{formatNaira(p.margin)}{p.uncostedLiters > 0 ? <span className="ml-1 text-xs text-amber-600" title={`${p.uncostedLiters} L with no known cost`}>*</span> : null}</td>
                    <td className="py-2 text-muted-foreground">{p.change?.decidedBy ?? p.change?.proposedBy ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {periods.some((p) => p.uncostedLiters > 0) ? <p className="text-xs text-muted-foreground">* Some litres had no delivery cost on record, so their margin is left out of margin per litre.</p> : null}
        </CardContent>
      </Card>
      {sim ? <Simulator sim={sim} /> : null}
    </div>
  )
}

function Simulator({ sim }: { sim: MarginImpact["simulator"][number] }) {
  const [price, setPrice] = useState(String(sim.pricePerLiter))
  const [volumePct, setVolumePct] = useState("0")
  const next = Number(price.replace(/,/g, ""))
  const pct = Number(volumePct)
  const cost = sim.unitCost
  const valid = Number.isFinite(next) && next > 0 && Number.isFinite(pct) && pct > -100
  const nowPerDay = cost === null ? null : (sim.pricePerLiter - cost) * sim.litersPerDay
  const nextVolume = sim.litersPerDay * (1 + (valid ? pct : 0) / 100)
  const nextPerDay = cost === null || !valid ? null : (next - cost) * nextVolume
  // Litres a day needed at the new price to keep today's margin a day.
  const breakEven = cost === null || !valid || next <= cost || nowPerDay === null ? null : nowPerDay / (next - cost)

  return (
    <Card>
      <CardHeader>
        <CardTitle>What if the {sim.productType} price changes?</CardTitle>
        <CardDescription>
          Today: {formatNaira(sim.pricePerLiter)} a litre, cost {cost === null ? "unknown (no delivery cost on record)" : formatNaira(cost)}, {sim.litersPerDay.toLocaleString()} L a day over the last {sim.volumeDays} days.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4 sm:grid-cols-[repeat(2,minmax(0,12rem))_1fr] sm:items-end">
        <div className="grid gap-1">
          <Label htmlFor="sim-price">New price / L</Label>
          <Input id="sim-price" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} />
        </div>
        <div className="grid gap-1">
          <Label htmlFor="sim-vol">Volume change %</Label>
          <Input id="sim-vol" inputMode="decimal" value={volumePct} onChange={(e) => setVolumePct(e.target.value)} />
        </div>
        <dl className="grid grid-cols-2 gap-x-6 gap-y-1 text-sm sm:grid-cols-3">
          <div><dt className="text-xs text-muted-foreground">Margin a day now</dt><dd className="font-mono tabular-nums">{nowPerDay === null ? "—" : formatNaira(nowPerDay)}</dd></div>
          <div><dt className="text-xs text-muted-foreground">Margin a day after</dt><dd className={`font-mono tabular-nums ${nextPerDay !== null && nowPerDay !== null && nextPerDay < nowPerDay ? "text-red-600" : ""}`}>{nextPerDay === null ? "—" : formatNaira(nextPerDay)}</dd></div>
          <div><dt className="text-xs text-muted-foreground">L / day to break even</dt><dd className="font-mono tabular-nums">{breakEven === null ? "—" : `${Math.round(breakEven).toLocaleString()} L`}</dd></div>
        </dl>
        <p className="text-xs text-muted-foreground sm:col-span-3">An estimate at today&apos;s cost. Changing the price still goes through Update Prices and its approval rules.</p>
      </CardContent>
    </Card>
  )
}
