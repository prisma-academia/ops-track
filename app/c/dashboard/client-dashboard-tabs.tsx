"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { Car, CreditCard, Fuel, LayoutDashboard, MapPin, Plus, Receipt, User, Users } from "lucide-react";

import { Button } from "@/components/ui/button";
import { AppIcon } from "@/components/ui/app-icon";
import { useFleet } from "./fleet-context";
import { DriversPanel, VehiclesPanel } from "./client-fleet-panels";

type TabKey = "overview" | "stations" | "vehicles" | "drivers";

/**
 * Client island: the tab bar and quick actions. Read-only panels are rendered
 * on the server and passed in; the fleet panels are interactive.
 */
export function ClientDashboardTabs({
  billingModel,
  stationCount,
  panels,
}: {
  billingModel: string;
  stationCount: number;
  panels: { overview: ReactNode; stations: ReactNode };
}) {
  const [activeTab, setActiveTab] = useState<TabKey>("overview");
  const { vehicles, drivers, openModal, canManage } = useFleet();

  const tabs = [
    { key: "overview", label: "Fleet Summary", icon: LayoutDashboard },
    { key: "stations", label: `Permitted Branches (${stationCount})`, icon: MapPin },
    { key: "vehicles", label: `Fleet Vehicles (${vehicles.length})`, icon: Car },
    { key: "drivers", label: `Authorized Drivers (${drivers.length})`, icon: Users },
  ] as const;

  return (
    <>
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 border-b border-border pb-2 pt-2">
        <div className="flex items-center gap-1.5 overflow-x-auto text-sm no-scrollbar">
          {tabs.map((tab) => {
            const isActive = activeTab === tab.key;
            return (
              <button
                key={tab.key}
                onClick={() => setActiveTab(tab.key)}
                className={`flex items-center gap-2 px-3.5 py-2 rounded-xl font-medium text-xs whitespace-nowrap transition-colors cursor-pointer ${
                  isActive
                    ? "bg-primary text-primary-foreground shadow-xs font-semibold"
                    : "text-muted-foreground hover:bg-muted/70 hover:text-foreground"
                }`}
              >
                <AppIcon icon={tab.icon} size={16} strokeWidth={2} className="size-4 shrink-0 text-current" />
                <span>{tab.label}</span>
              </button>
            );
          })}
          {/* COM-004: fill history and the ledger have their own sections now. */}
          {[
            { href: "/fills", label: "Fuel Dispenses", icon: Fuel },
            { href: "/statement", label: "Wallet Ledger", icon: Receipt },
          ].map((l) => (
            <Link
              key={l.href}
              href={l.href}
              className="flex items-center gap-2 px-3.5 py-2 rounded-xl font-medium text-xs whitespace-nowrap transition-colors text-muted-foreground hover:bg-muted/70 hover:text-foreground"
            >
              <AppIcon icon={l.icon} size={16} strokeWidth={2} className="size-4 shrink-0 text-current" />
              <span>{l.label}</span>
            </Link>
          ))}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {billingModel === "PREPAID" ? (
            <Button onClick={() => openModal("top-up")} size="sm" className="gap-1.5 text-xs font-semibold shadow-xs">
              <AppIcon icon={Plus} size={15} strokeWidth={2} />
              Fund Wallet
            </Button>
          ) : (
            <Button
              onClick={() => openModal("top-up")}
              variant="outline"
              size="sm"
              className="gap-1.5 text-xs font-semibold shadow-xs border-border"
            >
              <AppIcon icon={CreditCard} size={15} strokeWidth={2} />
              Settle Debt
            </Button>
          )}

          {canManage ? (
            <>
              <Button onClick={() => openModal("vehicle")} variant="outline" size="sm" className="gap-1.5 text-xs font-medium border-border">
                <AppIcon icon={Car} size={15} strokeWidth={2} />
                Add Vehicle
              </Button>

              <Button onClick={() => openModal("driver")} variant="outline" size="sm" className="gap-1.5 text-xs font-medium border-border">
                <AppIcon icon={User} size={15} strokeWidth={2} />
                Add Driver
              </Button>
            </>
          ) : null}
        </div>
      </div>

      {activeTab === "overview" && panels.overview}
      {activeTab === "stations" && panels.stations}
      {activeTab === "vehicles" && <VehiclesPanel />}
      {activeTab === "drivers" && <DriversPanel />}
    </>
  );
}
