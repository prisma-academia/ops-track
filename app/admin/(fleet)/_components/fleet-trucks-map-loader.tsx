"use client"

import dynamic from "next/dynamic"
import { Skeleton } from "@/components/ui/skeleton"
import type { FleetMapTruck } from "../_data/fleet-map"

const FleetTrucksMap = dynamic(() => import("./fleet-trucks-map"), {
  ssr: false,
  loading: () => (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <Skeleton key={i} className="h-[88px] w-full rounded-2xl" />
        ))}
      </div>
      <Skeleton className="h-[560px] w-full rounded-xl" />
    </div>
  ),
})

export default function FleetTrucksMapLoader({ trucks }: { trucks: FleetMapTruck[] }) {
  return <FleetTrucksMap trucks={trucks} />
}
