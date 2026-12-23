import type { FleetOverviewData } from "../../types"
import { DashboardOverviewCardV3 } from "@/components/dashboards/dashboard-card"
import { Truck as TruckDeliveryIcon } from "lucide-react";

export function OutstandingFleet({ data }: { data: FleetOverviewData }) {
  return (
    <DashboardOverviewCardV3
      data={{
        formattedValue: data.kpi.outstandingFleet.formattedValue,
        subtitle: data.kpi.outstandingFleet.subtitle,
        subtitleClassName: data.kpi.outstandingFleet.subtitleClassName,
      }}
      title="Outstanding Transport"
      icon={TruckDeliveryIcon}
      period="All-time balance"
    />
  )
}
