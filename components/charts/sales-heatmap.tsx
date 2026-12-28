"use client"

import { HugeiconsIcon } from "@hugeicons/react"
import { Calendar03Icon } from "@hugeicons/core-free-icons"

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import {
  EChartsHeatmapChart,
  type ChartConfig,
  type HeatmapDatum,
} from "@/components/evilcharts/charts/echarts-heatmap-chart"
import { formatShortCurrency } from "@/lib/utils"

const chartConfig = {
  revenue: {
    label: "Sales",
    colors: {
      light: ["#c8f3e8", "#5fd4bb", "#18a58c", "#0b6b5b"],
      dark: ["#0b3d35", "#0f7a68", "#2dc4a8", "#b6f2e4"],
    },
  },
} satisfies ChartConfig

function formatDay(date: string) {
  return new Date(Date.parse(`${date}T00:00:00Z`)).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  })
}

export function SalesHeatmapCard({
  data,
  from,
  to,
  className,
}: {
  data: HeatmapDatum[]
  /** ISO dates (YYYY-MM-DD), inclusive. */
  from: string
  to: string
  className?: string
}) {
  const total = data.reduce((s, d) => s + d.value, 0)
  const best = data.reduce<HeatmapDatum | null>((b, d) => (!b || d.value > b.value ? d : b), null)
  const activeDays = data.filter((d) => d.value > 0).length
  const avg = activeDays > 0 ? total / activeDays : 0

  const sorted = data
    .map((d) => d.value)
    .filter((v) => v > 0)
    .sort((a, b) => a - b)
  const q = (p: number) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] ?? 0
  const thresholds = sorted.length > 3 ? [q(0.25), q(0.5), q(0.8)] : undefined

  const stats = [
    { label: "Total sales", value: formatShortCurrency(total) },
    {
      label: "Best day",
      value: best ? formatDay(best.date) : "-",
      sub: best ? formatShortCurrency(best.value) : undefined,
    },
    { label: "Avg / active day", value: formatShortCurrency(avg) },
  ]

  return (
    <Card className={className ?? "h-full py-6 gap-5"}>
      <CardHeader className="px-6">
        <div className="flex items-center gap-3">
          <div className="flex size-10 items-center justify-center rounded-xl bg-sky-500/10 text-sky-500 ring-1 ring-sky-500/20">
            <HugeiconsIcon icon={Calendar03Icon} size={20} strokeWidth={1.8} />
          </div>
          <div>
            <CardTitle className="text-lg font-medium">Sales Heatmap</CardTitle>
            <CardDescription>Daily sales intensity, last 6 months</CardDescription>
          </div>
        </div>
      </CardHeader>
      <CardContent className="flex flex-1 flex-col gap-5 px-6">
        <div className="grid grid-cols-3 gap-3">
          {stats.map((s) => (
            <div key={s.label} className="rounded-xl border border-border/60 bg-muted/20 p-3.5">
              <p className="text-xs text-muted-foreground">{s.label}</p>
              <p className="mt-1 text-lg font-semibold leading-none tracking-tight tabular-nums">
                {s.value}
              </p>
              {s.sub && <p className="mt-1 text-xs text-muted-foreground tabular-nums">{s.sub}</p>}
            </div>
          ))}
        </div>
        <EChartsHeatmapChart
          className="min-h-[180px] w-full flex-1"
          data={data}
          config={chartConfig}
          range={[from, to]}
          weekStart="monday"
          thresholds={thresholds}
        >
          <EChartsHeatmapChart.Cell dataKey="revenue" radius={3} gap={3} />
          <EChartsHeatmapChart.MonthLabel />
          <EChartsHeatmapChart.DayLabel labels={["", "Mon", "", "Wed", "", "Fri", ""]} />
          <EChartsHeatmapChart.Tooltip />
          <EChartsHeatmapChart.Legend align="left" lessLabel="Quiet" moreLabel="Busy" />
        </EChartsHeatmapChart>
      </CardContent>
    </Card>
  )
}
