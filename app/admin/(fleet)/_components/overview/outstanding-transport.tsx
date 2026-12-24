import type { FleetOverviewData } from "../../types"
import { DashboardOverviewCardV3 } from "@/components/dashboards/dashboard-card"
import { Truck as TruckDeliveryIcon } from "lucide-react";

export function OutstandingTransport({ data }: { data: FleetOverviewData }) {
  return (
    <DashboardOverviewCardV3
      data={{
        formattedValue: data.kpi.outstandingTransport.formattedValue,
        subtitle: data.kpi.outstandingTransport.subtitle,
        subtitleClassName: data.kpi.outstandingTransport.subtitleClassName,
      }}
      title="Outstanding Transport"
      icon={TruckDeliveryIcon}
      period="All-time balance"
    />
  )
}
