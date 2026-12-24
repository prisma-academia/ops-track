import type { FleetOverviewData } from "../../types"
import { DashboardOverviewCardV3 } from "@/components/dashboards/dashboard-card"
import { TriangleAlert as Alert02Icon } from "lucide-react";

export function ShortageDeductions({ data }: { data: FleetOverviewData }) {
  return (
    <DashboardOverviewCardV3
      data={{
        formattedValue: data.kpi.shortageDeductions.formattedValue,
        percentageChange: data.kpi.shortageDeductions.percentageChange,
        subtitle: data.kpi.shortageDeductions.subtitle,
        subtitleClassName: data.kpi.shortageDeductions.subtitleClassName,
      }}
      title="Loss"
      icon={Alert02Icon}
      period={data.period || "Last 30 days"}
    />
  )
}
