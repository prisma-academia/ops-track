"use client"

import { ArrowDownLeft, ArrowUpRight } from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { EChartsPieChart, type ChartConfig } from "@/components/evilcharts/charts/echarts-pie-chart"
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip"
import { cn, formatShortCurrency } from "@/lib/utils"
import { formatTransactionCategoryLabel } from "@/lib/finance/transaction-labels"

export type PaymentsInsightsData = {
  inflow: { count: number; amount: number }
  outflow: { count: number; amount: number }
  categories: { category: string; amount: number; count: number }[]
}

const PALETTE = [
  { light: "#3b82f6", dark: "#60a5fa" },
  { light: "#10b981", dark: "#34d399" },
  { light: "#f59e0b", dark: "#fbbf24" },
  { light: "#8b5cf6", dark: "#a78bfa" },
  { light: "#e11d48", dark: "#fb7185" },
  { light: "#06b6d4", dark: "#22d3ee" },
  { light: "#84cc16", dark: "#a3e635" },
]

const PILLS = 24
const full = (v: number) =>
  `₦${v.toLocaleString("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

function PillBar({ value, className }: { value: number; className: string }) {
  const filled = Math.round(Math.max(0, Math.min(1, value)) * PILLS)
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
          className={cn("h-2.5 flex-1 rounded-full", i < filled ? className : "bg-muted")}
        />
      ))}
    </div>
  )
}

function FlowRow({
  icon: Icon,
  label,
  count,
  amount,
  share,
  tone,
  bar,
}: {
  icon: React.ComponentType<{ className?: string }>
  label: string
  count: number
  amount: number
  share: number
  tone: string
  bar: string
}) {
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-3">
        <span className="flex items-center gap-2 text-sm font-medium">
          <span className={cn("grid size-7 place-items-center rounded-lg", tone)}>
            <Icon className="size-4" />
          </span>
          {label}
          <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-medium tabular-nums text-muted-foreground">
            {count.toLocaleString()} {count === 1 ? "payment" : "payments"}
          </span>
        </span>
        <Tooltip>
          <TooltipTrigger asChild>
            <span className="cursor-default text-sm font-semibold tabular-nums">
              {formatShortCurrency(amount)}
              <span className="ml-1.5 text-xs font-medium text-muted-foreground">
                {(share * 100).toFixed(0)}%
              </span>
            </span>
          </TooltipTrigger>
          <TooltipContent className="px-3 py-1.5 font-mono text-sm tracking-tight">{full(amount)}</TooltipContent>
        </Tooltip>
      </div>
      <PillBar value={share} className={bar} />
    </div>
  )
}

export function PaymentsInsights({ data }: { data: PaymentsInsightsData }) {
  const { inflow, outflow, categories } = data
  const volume = inflow.amount + outflow.amount
  const count = inflow.count + outflow.count
  const net = inflow.amount - outflow.amount
  const share = (v: number) => (volume > 0 ? v / volume : 0)

  const chartConfig: ChartConfig = {}
  categories.forEach((c, i) => {
    const p = PALETTE[i % PALETTE.length]
    chartConfig[`c-${i}`] = {
      label: formatTransactionCategoryLabel(c.category),
      colors: { light: [p.light], dark: [p.dark] },
    }
  })
  const chartData = categories.map((c, i) => ({
    key: `c-${i}`,
    label: formatTransactionCategoryLabel(c.category),
    amount: c.amount,
  }))
  const catTotal = categories.reduce((s, c) => s + c.amount, 0)

  return (
    <TooltipProvider delayDuration={200}>
      <div className="grid items-stretch gap-6 lg:grid-cols-2">
        {/* Cash flow tracker */}
        <Card className="h-full gap-0 border-border/40 py-0 shadow-xs">
          <CardHeader className="border-b border-border/40 px-6 py-4">
            <CardTitle className="text-base font-semibold">Cash Flow</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-1 flex-col gap-6 px-6 py-5">
            <div className="flex flex-wrap items-start justify-between gap-x-8 gap-y-4">
              <div>
                <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
                  Total payment volume
                </p>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <p className="mt-1 w-fit cursor-default text-4xl font-semibold tracking-tight tabular-nums">
                      {formatShortCurrency(volume)}
                    </p>
                  </TooltipTrigger>
                  <TooltipContent className="px-3 py-1.5 font-mono text-sm tracking-tight">{full(volume)}</TooltipContent>
                </Tooltip>
                <p className="mt-1 text-xs text-muted-foreground">
                  across {count.toLocaleString()} {count === 1 ? "payment" : "payments"}
                </p>
              </div>
              <div className="sm:text-right">
                <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
                  Net balance
                </p>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <p
                      className={cn(
                        "mt-1 w-fit cursor-default text-4xl font-semibold tracking-tight tabular-nums sm:ml-auto",
                        net >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400",
                      )}
                    >
                      {net >= 0 ? "+" : "-"}
                      {formatShortCurrency(Math.abs(net))}
                    </p>
                  </TooltipTrigger>
                  <TooltipContent className="px-3 py-1.5 font-mono text-sm tracking-tight">
                    {net >= 0 ? "+" : "-"}
                    {full(Math.abs(net))}
                  </TooltipContent>
                </Tooltip>
                <p className="mt-1 text-xs text-muted-foreground">inflow minus outflow</p>
              </div>
            </div>

            <div className="space-y-5">
              <FlowRow
                icon={ArrowDownLeft}
                label="Inflow"
                count={inflow.count}
                amount={inflow.amount}
                share={share(inflow.amount)}
                tone="bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                bar="bg-emerald-500"
              />
              <FlowRow
                icon={ArrowUpRight}
                label="Outflow"
                count={outflow.count}
                amount={outflow.amount}
                share={share(outflow.amount)}
                tone="bg-rose-500/10 text-rose-600 dark:text-rose-400"
                bar="bg-rose-500"
              />
            </div>
          </CardContent>
        </Card>

        {/* Category mix */}
        <Card className="h-full gap-0 border-border/40 py-0 shadow-xs">
          <CardHeader className="flex flex-row items-baseline gap-2 px-6 pb-0 pt-5">
            <CardTitle className="text-base font-semibold">Payments by category</CardTitle>
            <span className="text-sm text-muted-foreground">All time</span>
          </CardHeader>
          <CardContent className="flex flex-1 items-center px-6 py-5">
            {categories.length === 0 ? (
              <div className="flex h-48 w-full items-center justify-center text-sm text-muted-foreground">
                No payments recorded yet.
              </div>
            ) : (
              <div className="flex w-full flex-wrap items-center gap-x-8 gap-y-5 sm:flex-nowrap">
                <div className="relative mx-auto aspect-square w-44 shrink-0">
                  <EChartsPieChart
                    data={chartData}
                    config={chartConfig}
                    dataKey="amount"
                    nameKey="key"
                    className="h-full w-full"
                  >
                    <EChartsPieChart.Pie
                      innerRadius="68%"
                      outerRadius="96%"
                      paddingAngle={2}
                      cornerRadius={4}
                    />
                  </EChartsPieChart>
                  <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                    <span className="text-2xl font-semibold tracking-tight tabular-nums">
                      {formatShortCurrency(catTotal)}
                    </span>
                    <span className="text-xs text-muted-foreground">total</span>
                  </div>
                </div>

                <ul className="min-w-0 flex-1 space-y-3.5">
                  {categories.map((c, i) => (
                    <li key={c.category} className="flex items-center justify-between gap-4 text-sm">
                      <span className="flex min-w-0 items-center gap-3">
                        <span
                          className="size-2.5 shrink-0 rounded-full"
                          style={{ backgroundColor: PALETTE[i % PALETTE.length].light }}
                        />
                        <span className="truncate font-medium">
                          {formatTransactionCategoryLabel(c.category)}
                        </span>
                      </span>
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <span className="shrink-0 cursor-default font-semibold tabular-nums">
                            {formatShortCurrency(c.amount)}
                          </span>
                        </TooltipTrigger>
                        <TooltipContent className="px-3 py-1.5 font-mono text-sm tracking-tight">
                          {full(c.amount)} · {c.count} {c.count === 1 ? "payment" : "payments"}
                        </TooltipContent>
                      </Tooltip>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </TooltipProvider>
  )
}
