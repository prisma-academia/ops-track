"use client"

import { motion, useReducedMotion } from "motion/react"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  SunriseIcon,
  Sun03Icon,
  SunsetIcon,
  Moon02Icon,
  Clock02Icon,
} from "@hugeicons/core-free-icons"

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { cn, formatShortCurrency } from "@/lib/utils"
import { MOTION } from "@/components/motion/presets"

export type TimeOfDayKey = "morning" | "afternoon" | "evening" | "night"
export type TimeOfDaySales = Record<TimeOfDayKey, number>

const PERIODS = [
  { key: "morning", label: "Morning", hours: "5am - 12pm", icon: SunriseIcon, tone: "text-amber-500 bg-amber-500/10 ring-amber-500/20", bar: "from-amber-300 to-amber-500" },
  { key: "afternoon", label: "Afternoon", hours: "12pm - 5pm", icon: Sun03Icon, tone: "text-orange-500 bg-orange-500/10 ring-orange-500/20", bar: "from-orange-300 to-orange-500" },
  { key: "evening", label: "Evening", hours: "5pm - 9pm", icon: SunsetIcon, tone: "text-rose-500 bg-rose-500/10 ring-rose-500/20", bar: "from-rose-300 to-rose-500" },
  { key: "night", label: "Night", hours: "9pm - 5am", icon: Moon02Icon, tone: "text-indigo-500 bg-indigo-500/10 ring-indigo-500/20", bar: "from-indigo-300 to-indigo-500" },
] as const

export function TimeOfDaySalesCard({
  data,
  className,
}: {
  data: TimeOfDaySales
  className?: string
}) {
  const reduce = useReducedMotion()
  const total = PERIODS.reduce((s, p) => s + data[p.key], 0)
  const max = Math.max(...PERIODS.map((p) => data[p.key]))
  const peak = total > 0 ? PERIODS.find((p) => data[p.key] === max) : undefined

  return (
    <Card className={className ?? "h-full py-6 gap-5"}>
      <CardHeader className="px-6">
        <div className="flex items-center gap-3">
          <div className="flex size-10 items-center justify-center rounded-xl bg-violet-500/10 text-violet-500 ring-1 ring-violet-500/20">
            <HugeiconsIcon icon={Clock02Icon} size={20} strokeWidth={1.8} />
          </div>
          <div>
            <CardTitle className="text-lg font-medium">Peak Sales Time</CardTitle>
            <CardDescription>When customers buy the most</CardDescription>
          </div>
        </div>
      </CardHeader>
      <CardContent className="flex flex-1 flex-col gap-4 px-6">
        {peak && (
          <div className="flex items-center justify-between rounded-xl border border-border/60 bg-muted/20 p-3.5">
            <div>
              <p className="text-xs text-muted-foreground">Busiest period</p>
              <p className="text-base font-semibold tracking-tight">{peak.label}</p>
            </div>
            <Badge variant="secondary" className="tabular-nums">
              {((data[peak.key] / total) * 100).toFixed(0)}% of sales
            </Badge>
          </div>
        )}
        <div className="flex flex-1 flex-col justify-between gap-4">
          {PERIODS.map((p, i) => {
            const value = data[p.key]
            const pct = total > 0 ? (value / total) * 100 : 0
            const width = max > 0 ? (value / max) * 100 : 0
            const isPeak = peak?.key === p.key
            return (
              <div key={p.key} className="flex items-center gap-3">
                <div
                  className={cn(
                    "flex size-10 shrink-0 items-center justify-center rounded-xl ring-1",
                    p.tone,
                  )}
                >
                  <HugeiconsIcon icon={p.icon} size={20} strokeWidth={1.8} />
                </div>
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="flex items-baseline justify-between gap-2">
                    <div className="flex items-baseline gap-2">
                      <span className="text-sm font-semibold">{p.label}</span>
                      <span className="text-[11px] text-muted-foreground">{p.hours}</span>
                    </div>
                    <span className="text-sm font-semibold tabular-nums">
                      {formatShortCurrency(value)}
                      <span className="ml-1.5 text-xs font-medium text-muted-foreground">
                        {pct.toFixed(0)}%
                      </span>
                    </span>
                  </div>
                  <div className="h-2.5 overflow-hidden rounded-full bg-muted">
                    <motion.div
                      className={cn(
                        "h-full rounded-full bg-gradient-to-r",
                        p.bar,
                        !isPeak && "opacity-70",
                      )}
                      initial={reduce ? false : { width: 0 }}
                      animate={{ width: `${width}%` }}
                      transition={{
                        duration: MOTION.slow + 0.3,
                        ease: MOTION.ease,
                        delay: 0.15 + i * MOTION.stagger,
                      }}
                    />
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      </CardContent>
    </Card>
  )
}
