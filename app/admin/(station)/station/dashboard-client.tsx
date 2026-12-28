"use client"

import {
  DashboardOverviewCardV3,
} from "@/components/dashboards/dashboard-card"
import {
  FuelStationIcon,
  UserGroupIcon,
  Invoice01Icon,
  CreditCardPosIcon,
  DeliveryTruck01Icon,
  Analytics01Icon,
  AlertCircleIcon,
} from "@hugeicons/core-free-icons"
import { RevealGroup, RevealItem } from "@/components/motion/reveal"
import { SalesOverviewChartCard, type SalesOverviewChartPoint } from "@/components/charts/sales-overview"
import { SalesHeatmapCard } from "@/components/charts/sales-heatmap"
import { TimeOfDaySalesCard, type TimeOfDaySales } from "@/components/charts/time-of-day-sales"
import { SegmentBreakdownChartCard, buildSalesStats, type SegmentBreakdownPoint } from "@/components/charts/earn-report"

export type TopStatMetric = {
  value: number;
  percentageChange: number;
};

export type TopStats = {
  totalStations: TopStatMetric;
  totalUsers: TopStatMetric;
  totalRevenue: TopStatMetric;
  totalExpenses: TopStatMetric;
  totalFuelCost: TopStatMetric;
  netProfit: TopStatMetric;
  activeDeliveries: TopStatMetric;
};

export type MonthlyData = {
  month: string;
  revenue: number;
  expenses: number;
  fuelCost?: number;
};

export type ProductVolumeTotals = {
  PMS: number;
  AGO: number;
  DPK: number;
  LPG: number;
};

interface DashboardClientProps {
  topStats: TopStats;
  monthlyData: MonthlyData[];
  productVolumeTotals: ProductVolumeTotals;
  period?: string;
  heatmapData: { date: string; value: number }[];
  heatmapFrom: string;
  heatmapTo: string;
  timeOfDay: TimeOfDaySales;
}

function formatCurrency(value: number) {
  if (Math.abs(value) >= 1_000_000) {
    return '₦' + (value / 1_000_000).toFixed(1).replace(/\.0$/, '') + 'M';
  }
  if (Math.abs(value) >= 1_000) {
    return '₦' + (value / 1_000).toFixed(1).replace(/\.0$/, '') + 'k';
  }
  return '₦' + value.toLocaleString();
}

export function DashboardClient({ topStats, monthlyData, productVolumeTotals, period = "Last 30 days", heatmapData, heatmapFrom, heatmapTo, timeOfDay }: DashboardClientProps) {
  const statsCardsData = [
    {
      title: "Total Stations",
      icon: FuelStationIcon,
      formattedValue: topStats.totalStations.value.toLocaleString(),
      percentageChange: topStats.totalStations.percentageChange,
    },
    {
      title: "Total Revenue",
      icon: CreditCardPosIcon,
      formattedValue: formatCurrency(topStats.totalRevenue.value),
      percentageChange: topStats.totalRevenue.percentageChange,
    },
    {
      title: "Total Expenses",
      icon: Invoice01Icon,
      formattedValue: formatCurrency(topStats.totalExpenses.value),
      percentageChange: topStats.totalExpenses.percentageChange,
    },
    {
      title: "Fuel Cost",
      icon: AlertCircleIcon,
      formattedValue: formatCurrency(topStats.totalFuelCost.value),
      percentageChange: topStats.totalFuelCost.percentageChange,
    },
    {
      title: "Net Profit",
      icon: Analytics01Icon,
      formattedValue: formatCurrency(topStats.netProfit.value),
      percentageChange: topStats.netProfit.percentageChange,
    },
  ]

  const salesChartData: SalesOverviewChartPoint[] = monthlyData.map((m) => ({
    name: m.month,
    earning: m.revenue,
    expense: m.expenses,
    loss: m.fuelCost ?? 0,
  }))

  const volumeSegments: SegmentBreakdownPoint[] = [
    { label: "PMS", value: productVolumeTotals.PMS },
    { label: "AGO", value: productVolumeTotals.AGO },
    { label: "DPK", value: productVolumeTotals.DPK },
    { label: "LPG", value: productVolumeTotals.LPG },
  ]

  return (
    <div className="space-y-6">
      {/* Top Stats Row */}
      <RevealGroup className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-4">
        {statsCardsData.map((item, index) => (
          <RevealItem key={index}>
            <DashboardOverviewCardV3
              data={{
                formattedValue: item.formattedValue,
                percentageChange: item.percentageChange,
              }}
              title={item.title}
              icon={item.icon}
              period={period}
              className="h-full"
            />
          </RevealItem>
        ))}
      </RevealGroup>

      {/* Cards Stats Row 2: Charts */}
      <div className="grid gap-6 lg:grid-cols-3 items-stretch">
        <RevealItem standalone delay={0.3} className="lg:col-span-2 h-full">
          <SalesOverviewChartCard
            title="Revenue, Costs & Profit"
            chartData={salesChartData}
            lossLabel="Fuel Cost"
          />
        </RevealItem>
        <RevealItem standalone delay={0.38} className="h-full">
          <SegmentBreakdownChartCard
            title="Revenue Breakdown"
            segments={volumeSegments}
            unitSuffix="L"
            stats={buildSalesStats({
              revenue: topStats.totalRevenue.value,
              profit: topStats.netProfit.value,
              expense: topStats.totalExpenses.value,
              loss: topStats.totalFuelCost.value,
              lossLabel: "Fuel Cost",
            })}
          />
        </RevealItem>
      </div>

      {/* Row 3: sales heatmap (left) + peak sales day (right) */}
      <div className="grid gap-6 lg:grid-cols-3 items-stretch">
        <RevealItem standalone delay={0.46} className="lg:col-span-2 h-full">
          <SalesHeatmapCard data={heatmapData} from={heatmapFrom} to={heatmapTo} />
        </RevealItem>
        <RevealItem standalone delay={0.54} className="h-full">
          <TimeOfDaySalesCard
            data={timeOfDay}
            avgPerActiveDay={(() => {
              const active = heatmapData.filter((d) => d.value > 0)
              return active.length > 0
                ? active.reduce((sum, d) => sum + d.value, 0) / active.length
                : 0
            })()}
          />
        </RevealItem>
      </div>
    </div>
  )
}
