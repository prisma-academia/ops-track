"use client"

import { useState } from "react"
import { AnimatePresence, motion, useReducedMotion } from "motion/react"
import type { FleetOverviewData } from "../types"
import { AnimatedTabsList } from "@/components/dashboards/animated-tabs"
import { DashboardCard } from "@/components/dashboards/dashboard-card"
import { PerformanceList } from "./performance-list"
import { StationPerformanceList } from "./station-performance-list"

export function TopPerformers({ data }: { data: FleetOverviewData }) {
  const mappedSuppliers = data.supplierPerformance.map((s) => ({
    name: s.name,
    subtitle: `${s.trips} orders`,
    value: s.volume,
    amount: s.amount,
  }))

  const mappedTransporters = data.transporterPerformance.map((t) => ({
    name: t.transporter,
    subtitle: `${t.trips} trips`,
    value: t.volume,
    amount: t.amount,
  }))

  const mappedClients = data.clientPerformance.map((c) => ({
    name: c.name,
    subtitle: `${c.trips} deliveries`,
    value: c.volume,
    amount: c.amount,
  }))

  const [tab, setTab] = useState("suppliers")
  const reduce = useReducedMotion()

  const content =
    tab === "suppliers" ? (
      <PerformanceList data={mappedSuppliers} iconUrl="/assets/icons/supplier.png" />
    ) : tab === "transporters" ? (
      <PerformanceList data={mappedTransporters} iconUrl="/assets/icons/gas-truck.png" />
    ) : tab === "stations" ? (
      <StationPerformanceList data={data.stationPerformance} />
    ) : (
      <PerformanceList data={mappedClients} iconUrl="/assets/icons/oil-cleint.png" />
    )

  return (
    <DashboardCard
      title="Top Performers"
      action={
        <AnimatedTabsList
          size="sm"
          value={tab}
          onValueChange={setTab}
          tabs={[
            { value: "suppliers", label: "Suppliers" },
            { value: "transporters", label: "Transporters" },
            { value: "stations", label: "Stations" },
            { value: "clients", label: "B2B Clients" },
          ]}
        />
      }
      contentClassName="min-h-[24rem]"
    >
      <AnimatePresence mode="wait" initial={false}>
        <motion.div
          key={tab}
          initial={reduce ? false : { opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={reduce ? undefined : { opacity: 0, y: -4 }}
          transition={{ duration: 0.2 }}
        >
          {content}
        </motion.div>
      </AnimatePresence>
    </DashboardCard>
  )
}
