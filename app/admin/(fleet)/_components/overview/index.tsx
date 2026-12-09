import type { FleetOverviewData } from "../../types"
import { FleetStatGroupCard } from "./fleet-stat-group-card"
import { RevealGroup, RevealItem } from "@/components/motion/reveal"

export function Overview({ data }: { data: FleetOverviewData }) {
  return (
    <RevealGroup className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 md:col-span-full">
      {data.statGroups.map((group) => (
        <RevealItem key={group.id}>
          <FleetStatGroupCard group={group} />
        </RevealItem>
      ))}
    </RevealGroup>
  )
}
