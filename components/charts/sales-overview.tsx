"use client";

import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import { EvilComposedChart } from "@/components/evilcharts/charts/recharts-composed-chart";
import type { ChartConfig } from "@/components/evilcharts/ui/recharts-chart";
import { formatShortCurrency } from "@/lib/utils";
import type { FleetOverviewData } from "@/app/admin/(fleet)/types";

const formatYAxisNumber = (value: number) => formatShortCurrency(value);

const chartConfig = {
  earning: { label: "Revenue", colors: { light: ["#38bdf8", "#0ea5e9"], dark: ["#7dd3fc", "#38bdf8"] } },
  expense: { label: "Expense", colors: { light: ["#eab308"], dark: ["#facc15"] } },
  loss: { label: "Loss", colors: { light: ["#ef4444"], dark: ["#f87171"] } },
  profit: { label: "Profit", colors: { light: ["#10b981"], dark: ["#34d399"] } },
} satisfies ChartConfig;

export interface SalesOverviewChartPoint {
  name: string;
  earning: number;
  expense: number;
  loss?: number;
  profit?: number;
}

export interface SalesOverviewChartCardProps {
  title?: string;
  chartData: SalesOverviewChartPoint[];
  showLoss?: boolean;
  /** Legend/tooltip label for the third bar series (defaults to "Loss"). */
  lossLabel?: string;
}

/** Composed chart card (bars + profit line). Shared by the Fleet and Station dashboards. */
export function SalesOverviewChartCard({
  title = "Sales Overview",
  chartData,
  showLoss = true,
  lossLabel = "Loss",
}: SalesOverviewChartCardProps) {
  const config = { ...chartConfig, loss: { ...chartConfig.loss, label: lossLabel } } satisfies ChartConfig;
  const data = chartData.map((point) => ({
    name: point.name,
    earning: point.earning,
    expense: point.expense,
    loss: showLoss ? (point.loss ?? 0) : 0,
    profit:
      point.profit !== undefined
        ? point.profit
        : point.earning - point.expense - (showLoss ? (point.loss ?? 0) : 0),
  }));

  return (
    <Card className="w-full h-full py-6 gap-6">
      <CardHeader className="px-6">
        <CardTitle className="text-lg font-medium">{title}</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-1 flex-col px-6">
        <EvilComposedChart
          className="min-h-[320px] w-full flex-1"
          xDataKey="name"
          data={data}
          config={config}
          barGap={4}
          curveType="monotone"
        >
          <EvilComposedChart.Grid />
          <EvilComposedChart.XAxis dataKey="name" />
          <EvilComposedChart.YAxis tickFormatter={formatYAxisNumber} />
          <EvilComposedChart.Legend isClickable />
          <EvilComposedChart.Tooltip />
          <EvilComposedChart.Bar dataKey="earning" variant="gradient" isClickable />
          <EvilComposedChart.Bar dataKey="expense" variant="gradient" isClickable />
          {showLoss && <EvilComposedChart.Bar dataKey="loss" variant="gradient" isClickable />}
          <EvilComposedChart.Line dataKey="profit" glow isClickable>
            <EvilComposedChart.ActiveDot variant="colored-border" />
            <EvilComposedChart.Dot variant="default" />
          </EvilComposedChart.Line>
        </EvilComposedChart>
      </CardContent>
    </Card>
  );
}

export default function SalesOverviewChart({ data }: { data: FleetOverviewData }) {
  return <SalesOverviewChartCard chartData={data.salesOverview.points} showLoss />;
}
