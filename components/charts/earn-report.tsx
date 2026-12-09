"use client";

import * as React from "react";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { EvilPieChart } from "@/components/evilcharts/charts/recharts-pie-chart";
import type { ChartConfig } from "@/components/evilcharts/ui/recharts-chart";
import { cn, formatShortCurrency } from "@/lib/utils";
import type { FleetOverviewData } from "@/app/admin/(fleet)/types";

const SEGMENT_COLORS = [
  { light: "#3b82f6", dark: "#60a5fa" },
  { light: "#10b981", dark: "#34d399" },
  { light: "#f59e0b", dark: "#fbbf24" },
  { light: "#8b5cf6", dark: "#a78bfa" },
  { light: "#ef4444", dark: "#f87171" },
  { light: "#06b6d4", dark: "#22d3ee" },
];

export interface SegmentBreakdownPoint {
  label: string;
  value: number;
}

export interface SegmentStat {
  label: string;
  value: number;
  /** Dot color — matches the series color in the Sales Overview chart. */
  color: string;
}

/** Revenue / profit / expense / loss stats, colored like the Sales Overview series. */
export function buildSalesStats(input: {
  revenue: number;
  profit: number;
  expense: number;
  loss?: number;
  lossLabel?: string;
}): SegmentStat[] {
  return [
    { label: "Revenue", value: input.revenue, color: "#38bdf8" },
    { label: "Profit", value: input.profit, color: "#10b981" },
    { label: "Expense", value: input.expense, color: "#eab308" },
    ...(input.loss !== undefined
      ? [{ label: input.lossLabel ?? "Loss", value: input.loss, color: "#ef4444" }]
      : []),
  ];
}

export interface SegmentBreakdownChartCardProps {
  title?: string;
  segments: SegmentBreakdownPoint[];
  /** Unit suffix shown next to each segment's value, e.g. "L" */
  unitSuffix?: string;
  /** When given, these stats replace the per-segment list under the chart. */
  stats?: SegmentStat[];
}

/**
 * Generic donut breakdown card: total in the center, segment list with
 * percentage badges below. Shared between the Fleet and Station dashboards.
 */
export function SegmentBreakdownChartCard({
  title = "Breakdown",
  segments,
  unitSuffix = "",
  stats,
}: SegmentBreakdownChartCardProps) {
  // When stats are given, the donut plots them (colored like their indicator dots).
  const slices = stats
    ? stats.map((stat) => ({ label: stat.label, value: Math.max(stat.value, 0), light: stat.color, dark: stat.color }))
    : segments.map((item, index) => ({
        label: item.label,
        value: item.value,
        ...SEGMENT_COLORS[index % SEGMENT_COLORS.length],
      }));

  // Chart keys become CSS variable names, so they must not contain spaces
  // (e.g. "Fuel Cost" would silently lose its colour). Use safe keys + labels.
  const chartData = slices.map((item, index) => ({ name: `slice-${index}`, label: item.label, value: item.value }));

  const chartConfig = slices.reduce((acc, item, index) => {
    acc[`slice-${index}`] = { label: item.label, colors: { light: [item.light], dark: [item.dark] } };
    return acc;
  }, {} as ChartConfig);

  const total = chartData.reduce((acc, curr) => acc + curr.value, 0);

  const breakdown = segments.map((item, index) => ({
    id: index,
    label: item.label,
    color: SEGMENT_COLORS[index % SEGMENT_COLORS.length].light,
    value: item.value,
  }));

  return (
    <Card className="h-full w-full py-6 gap-6">
      <CardHeader className="px-6">
        <CardTitle>
          <h4 className="text-lg font-semibold">{title}</h4>
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col justify-between gap-2 flex-1 px-6">
        <div className="relative mx-auto h-[220px] w-full max-w-[260px]">
          <EvilPieChart
            className="h-full w-full"
            data={chartData}
            dataKey="value"
            nameKey="name"
            config={chartConfig}
          >
            <EvilPieChart.Tooltip />
            <EvilPieChart.Pie innerRadius="62%" outerRadius="92%" cornerRadius={6} paddingAngle={3} isClickable />
          </EvilPieChart>
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
            <span className="text-xs text-muted-foreground">{stats ? "Gross" : "Total"}</span>
            <span className="text-lg font-semibold tabular-nums">{stats ? formatShortCurrency(total) : total.toLocaleString()}</span>
          </div>
        </div>
        {stats ? (
          <div className="grid grid-cols-2 gap-3">
            {stats.map((stat) => (
              <div
                key={stat.label}
                className="flex flex-col gap-2 rounded-xl border border-border/60 bg-muted/20 p-3.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-muted-foreground">{stat.label}</span>
                  <span
                    className="h-2.5 w-2.5 shrink-0 rounded-full"
                    style={{ backgroundColor: stat.color }}
                  />
                </div>
                <span
                  className="text-sm font-bold tracking-tight sm:text-base"
                  title={`₦${stat.value.toLocaleString()}`}
                >
                  {formatShortCurrency(stat.value)}
                </span>
              </div>
            ))}
          </div>
        ) : (
        <div className="flex flex-col gap-3">
            {breakdown.map((item) => (
              <div key={item.id} className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <div
                    className="w-1 h-4 rounded-full"
                    style={{ backgroundColor: item.color }}
                  />
                  <h6 className={cn("text-sm font-medium leading-tight")}>
                    {item.label}
                  </h6>
                </div>
                <div className="flex items-center gap-1">
                  <h6 className="text-sm font-medium">
                    {item.value.toLocaleString()}{unitSuffix ? ` ${unitSuffix}` : ""}
                  </h6>
                  <Badge
                    className={cn(
                      "bg-teal-400/10",
                      "text-muted-foreground",
                      "shadow-none",
                    )}
                  >
                    {total > 0 ? ((item.value / total) * 100).toFixed(1) : 0}%
                  </Badge>
                </div>
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

export default function EarningReportChart({ data }: { data: FleetOverviewData }) {
  const segments: SegmentBreakdownPoint[] = data.productVolume.map((item) => ({
    label: item.productType,
    value: item.volume,
  }));

  return (
    <SegmentBreakdownChartCard
      title="Revenue Breakdown"
      segments={segments}
      unitSuffix="L"
      stats={buildSalesStats({
        revenue: data.salesOverview.revenue,
        profit: data.salesOverview.profit,
        expense: data.salesOverview.expense,
        loss: data.salesOverview.loss,
      })}
    />
  );
}
