"use client"

import { motion, useReducedMotion } from "motion/react"
import { HugeiconsIcon } from "@hugeicons/react"
import { Calendar03Icon } from "@hugeicons/core-free-icons"

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { cn, formatShortCurrency } from "@/lib/utils"
import { MOTION } from "@/components/motion/presets"

export type DayOfWeekKey = "mon" | "tue" | "wed" | "thu" | "fri" | "sat" | "sun"
export type TimeOfDaySales = Record<DayOfWeekKey, number>

const DAYS = [
  { key: "mon", label: "Monday", short: "Mon", bar: "from-teal-300 to-teal-500" },
  { key: "tue", label: "Tuesday", short: "Tue", bar: "from-emerald-300 to-emerald-500" },
  { key: "wed", label: "Wednesday", short: "Wed", bar: "from-cyan-300 to-cyan-500" },
  { key: "thu", label: "Thursday", short: "Thu", bar: "from-sky-300 to-sky-500" },
  { key: "fri", label: "Friday", short: "Fri", bar: "from-amber-300 to-amber-500" },
  { key: "sat", label: "Saturday", short: "Sat", bar: "from-orange-300 to-orange-500" },
  { key: "sun", label: "Sunday", short: "Sun", bar: "from-rose-300 to-rose-500" },
] as const

export function TimeOfDaySalesCard({
  data,
  avgPerActiveDay,
  className,
}: {
  data: TimeOfDaySales
  avgPerActiveDay?: number
  className?: string
}) {
  const reduce = useReducedMotion()
  const total = DAYS.reduce((s, d) => s + data[d.key], 0)
  const max = Math.max(...DAYS.map((d) => data[d.key]))
  const peak = total > 0 ? DAYS.find((d) => data[d.key] === max) : undefined

  return (
    <Card className={className ?? "h-full py-6 gap-5"}>
      <CardHeader className="px-6">
        <div className="flex items-center gap-3">
          <div className="flex size-10 items-center justify-center rounded-xl bg-violet-500/10 text-violet-500 ring-1 ring-violet-500/20">
            <HugeiconsIcon icon={Calendar03Icon} size={20} strokeWidth={1.8} />
          </div>
          <div>
            <CardTitle className="text-lg font-medium">Peak Sales Day</CardTitle>
            <CardDescription>Which days customers buy the most</CardDescription>
          </div>
        </div>
      </CardHeader>
      <CardContent className="flex flex-1 flex-col gap-4 px-6">
        {avgPerActiveDay !== undefined && (
          <div className="flex items-center justify-between rounded-xl border border-border/60 bg-muted/20 p-3.5">
            <div>
              <p className="text-xs text-muted-foreground">Avg / active day</p>
              <p className="text-base font-semibold tracking-tight tabular-nums">
                {formatShortCurrency(avgPerActiveDay)}
              </p>
            </div>
            {peak && (
              <Badge variant="secondary" className="tabular-nums">
                {peak.short} peak · {((data[peak.key] / total) * 100).toFixed(0)}%
              </Badge>
            )}
          </div>
        )}
        <div className="flex flex-1 flex-col justify-between gap-3">
          {DAYS.map((d, i) => {
            const value = data[d.key]
            const pct = total > 0 ? (value / total) * 100 : 0
            const width = max > 0 ? (value / max) * 100 : 0
            const isPeak = peak?.key === d.key
            return (
              <div key={d.key} className="flex items-center gap-3">
                <div
                  className={cn(
                    "flex h-8 w-11 shrink-0 items-center justify-center rounded-lg text-xs font-semibold",
                    isPeak
                      ? "bg-[image:var(--primary-gradient)] text-primary-foreground shadow-xs"
                      : "bg-muted text-muted-foreground",
                  )}
                >
                  {d.short}
                </div>
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-sm font-semibold">{d.label}</span>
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
                        isPeak ? "from-[var(--primary-from)] to-[var(--primary-to)]" : d.bar,
                        !isPeak && "opacity-70",
                      )}
                      initial={reduce ? false : { width: 0 }}
                      animate={{ width: `${width}%` }}
                      transition={{
                        duration: MOTION.slow + 0.3,
                        ease: MOTION.ease,
                        delay: 0.1 + i * MOTION.stagger,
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
