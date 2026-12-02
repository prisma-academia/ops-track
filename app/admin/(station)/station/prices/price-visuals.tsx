"use client"

import { Area, AreaChart, ResponsiveContainer } from "recharts"
import { TrendingDown, TrendingUp } from "lucide-react"

import { Avatar, AvatarFallback } from "@/components/ui/avatar"

export function stationInitials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  const letters = parts.slice(0, 2).map((part) => part[0]?.toUpperCase() ?? "")
  return letters.join("") || "ST"
}

export function StationPriceAvatar({ name }: { name: string }) {
  return (
    <Avatar className="size-9">
      <AvatarFallback className="bg-primary/10 text-[11px] font-semibold text-primary">
        {stationInitials(name)}
      </AvatarFallback>
    </Avatar>
  )
}

export function formatNaira(value: number) {
  return `₦${value.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

export function priceDirection(values: number[]) {
  if (values.length < 2) return 0
  return values[values.length - 1] - values[values.length - 2]
}

export function PriceSparkline({
  id,
  values,
  height = 32,
}: {
  id: string
  values: number[]
  height?: number
}) {
  if (values.length < 2) return null

  const delta = priceDirection(values)
  const color = delta > 0 ? "#10b981" : delta < 0 ? "#ef4444" : "#94a3b8"
  const gradientId = `price-spark-${id}`
  const data = values.map((value, index) => ({ index, value }))

  return (
    <div className="w-full" style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ top: 2, right: 0, left: 0, bottom: 0 }}>
          <defs>
            <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={color} stopOpacity={0.35} />
              <stop offset="100%" stopColor={color} stopOpacity={0} />
            </linearGradient>
          </defs>
          <Area
            type="monotone"
            dataKey="value"
            stroke={color}
            strokeWidth={1.75}
            fill={`url(#${gradientId})`}
            isAnimationActive={false}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  )
}

export function PriceTrend({ values }: { values: number[] }) {
  const delta = priceDirection(values)
  if (values.length < 2 || delta === 0) return null
  const up = delta > 0
  return (
    <span className={up ? "inline-flex items-center text-emerald-600" : "inline-flex items-center text-red-600"}>
      {up ? <TrendingUp className="size-3.5" /> : <TrendingDown className="size-3.5" />}
    </span>
  )
}
