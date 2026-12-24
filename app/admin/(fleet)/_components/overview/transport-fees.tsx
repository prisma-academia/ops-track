import type { FleetOverviewData } from "../../types"
import { DashboardOverviewCardV3 } from "@/components/dashboards/dashboard-card"
import { Coins as Coins01Icon } from "lucide-react";

export function TransportFees({ data }: { data: FleetOverviewData }) {
  return (
    <DashboardOverviewCardV3
      data={{
        formattedValue: data.kpi.transportFees.formattedValue,
        percentageChange: data.kpi.transportFees.percentageChange,
      }}
      title="Transport Fees Paid"
      icon={Coins01Icon}
      period={data.period || "Last 30 days"}
    />
  )
}
