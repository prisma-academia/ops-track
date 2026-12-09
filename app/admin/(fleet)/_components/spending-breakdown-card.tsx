"use client";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { EChartsPieChart, type ChartConfig } from "@/components/evilcharts/charts/echarts-pie-chart";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { formatShortCurrency } from "@/lib/utils";
import type { SpendingBreakdownPoint } from "../types";

function formatFullCurrency(value: number) {
  return `₦${value.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

const PALETTE = [
  { light: "#3b82f6", dark: "#60a5fa" },
  { light: "#10b981", dark: "#34d399" },
  { light: "#f59e0b", dark: "#fbbf24" },
  { light: "#8b5cf6", dark: "#a78bfa" },
  { light: "#e11d48", dark: "#fb7185" },
  { light: "#06b6d4", dark: "#22d3ee" },
];

function segmentKey(index: number) {
  return `segment-${index}`;
}

export function SpendingBreakdownCard({
  segments,
}: {
  segments: SpendingBreakdownPoint[];
}) {
  const total = segments.reduce((sum, item) => sum + item.amount, 0);

  const chartConfig = (() => {
    const config: ChartConfig = {};
    segments.forEach((item, index) => {
      const c = PALETTE[index % PALETTE.length];
      config[segmentKey(index)] = { label: item.label, colors: { light: [c.light], dark: [c.dark] } };
    });
    return config;
  })();

  const chartData = segments.map((item, index) => ({
    key: segmentKey(index),
    label: item.label,
    amount: item.amount,
  }));

  return (
    <Card className="h-full border-border/40 shadow-xs py-0 gap-0">
      <CardHeader className="border-b border-border/40 px-6 py-4">
        <CardTitle className="text-base font-semibold">Spending Overview</CardTitle>
      </CardHeader>
      <CardContent className="px-6 py-5">
        {segments.length === 0 ? (
          <div className="flex h-48 items-center justify-center text-sm text-muted-foreground">
            No spending recorded for this period.
          </div>
        ) : (
          <div className="space-y-5">
            <div className="relative mx-auto aspect-square w-full max-w-[240px]">
              <EChartsPieChart
                data={chartData}
                config={chartConfig}
                dataKey="amount"
                nameKey="key"
                className="h-full w-full"
              >
                <EChartsPieChart.Pie
                  innerRadius="74%"
                  outerRadius="94%"
                  paddingAngle={6}
                  cornerRadius={10}
                  startAngle={-30}
                  endAngle={210}
                />
              </EChartsPieChart>
              <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                <span className="text-xs text-muted-foreground">Total spend</span>
                <span className="text-2xl font-semibold tracking-tight tabular-nums">
                  {formatShortCurrency(total)}
                </span>
              </div>
            </div>

            <div className="space-y-2 border-t border-border/40 pt-3">
              {segments.map((item, index) => {
                const pct = total > 0 ? (item.amount / total) * 100 : 0;
                return (
                  <div key={item.label} className="flex items-center justify-between gap-3 text-sm">
                    <span className="flex items-center gap-2 truncate font-medium text-foreground">
                      <span
                        className="h-4 w-1 shrink-0 rounded-full"
                        style={{ backgroundColor: PALETTE[index % PALETTE.length].light }}
                      />
                      {item.label}
                    </span>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <span className="shrink-0 font-semibold tabular-nums cursor-default">
                          {formatShortCurrency(item.amount)}
                          <span className="ml-1.5 text-xs font-medium text-muted-foreground">
                            {pct.toFixed(1)}%
                          </span>
                        </span>
                      </TooltipTrigger>
                      <TooltipContent className="font-mono text-sm tracking-tight px-3 py-1.5">
                        {formatFullCurrency(item.amount)}
                      </TooltipContent>
                    </Tooltip>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
