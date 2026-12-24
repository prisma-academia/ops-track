import type { FleetOverviewData } from "../../types"
import { DashboardOverviewCardV3 } from "@/components/dashboards/dashboard-card"
import { ReceiptText as Invoice01Icon } from "lucide-react";

export function OutstandingSales({ data }: { data: FleetOverviewData }) {
  return (
    <DashboardOverviewCardV3
      data={{
        formattedValue: data.kpi.outstandingSales.formattedValue,
        subtitle: data.kpi.outstandingSales.subtitle,
        subtitleClassName: data.kpi.outstandingSales.subtitleClassName,
      }}
      title="Outstanding Sales"
      icon={Invoice01Icon}
      period="All-time balance"
    />
  )
}
