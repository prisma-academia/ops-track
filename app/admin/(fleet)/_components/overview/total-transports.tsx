import type { FleetOverviewData } from "../../types"
import { DashboardOverviewCardV3 } from "@/components/dashboards/dashboard-card"
import { Droplet as DropletIcon } from "lucide-react";

export function TotalTransports({ data }: { data: FleetOverviewData }) {
  return (
    <DashboardOverviewCardV3
      data={{
        formattedValue: data.kpi.totalLitresOrdered.formattedValue,
        percentageChange: data.kpi.totalLitresOrdered.percentageChange,
      }}
      title="Total Litres Ordered"
      icon={DropletIcon}
      period={data.period || "Last 30 days"}
    />
  )
}
