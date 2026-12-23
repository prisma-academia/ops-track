import type { FleetOverviewData } from "../../types"
import { DashboardOverviewCardV3 } from "@/components/dashboards/dashboard-card"
import { TriangleAlert as Alert02Icon } from "lucide-react";

export function ShortageLoss({ data }: { data: FleetOverviewData }) {
  return (
    <DashboardOverviewCardV3
      data={{
        formattedValue: data.kpi.shortage.formattedValue,
        percentageChange: data.kpi.shortage.percentageChange,
        subtitle: data.kpi.shortage.subtitle,
        subtitleClassName: data.kpi.shortage.subtitleClassName,
      }}
      title="Loss"
      icon={Alert02Icon}
      period={data.period || "Last 30 days"}
    />
  )
}
