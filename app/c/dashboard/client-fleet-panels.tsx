"use client";

import type { ReactNode } from "react";
import { Car, Plus, Trash2, Users, type LucideIcon } from "lucide-react";

import { Card } from "@/components/shell";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { AppIcon } from "@/components/ui/app-icon";
import { useFleet, type FleetModal } from "./fleet-context";

function FleetPanel({
  title,
  description,
  addLabel,
  modal,
  emptyIcon,
  emptyText,
  emptyAddLabel,
  isEmpty,
  children,
}: {
  title: string;
  description: string;
  addLabel: string;
  modal: FleetModal;
  emptyIcon: LucideIcon;
  emptyText: string;
  emptyAddLabel: string;
  isEmpty: boolean;
  children: ReactNode;
}) {
  const { openModal, canManage } = useFleet();
  return (
    <Card className="p-5 sm:p-6 space-y-4 rounded-2xl border-border bg-card">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-border pb-3">
        <div>
          <h3 className="text-sm font-bold text-foreground">{title}</h3>
          <p className="text-xs text-muted-foreground mt-0.5">{description}</p>
        </div>
        {canManage ? (
          <Button size="sm" onClick={() => openModal(modal)} className="gap-1.5 text-xs font-semibold shadow-xs">
            <AppIcon icon={Plus} size={15} strokeWidth={2} />
            {addLabel}
          </Button>
        ) : null}
      </div>

      {isEmpty ? (
        <div className="text-center py-12 space-y-3">
          <AppIcon icon={emptyIcon} size={32} strokeWidth={2} className="mx-auto text-muted-foreground/40" />
          <p className="text-xs text-muted-foreground">{emptyText}</p>
          {canManage ? (
            <Button size="sm" variant="outline" onClick={() => openModal(modal)} className="text-xs gap-1.5">
              <AppIcon icon={Plus} size={15} strokeWidth={2} /> {emptyAddLabel}
            </Button>
          ) : null}
        </div>
      ) : (
        <div className="overflow-x-auto">{children}</div>
      )}
    </Card>
  );
}

function RemoveButton({ title, onClick }: { title: string; onClick: () => void }) {
  return (
    <Button
      variant="ghost"
      size="icon"
      className="size-7 text-muted-foreground hover:text-destructive hover:bg-destructive/10 rounded-lg"
      onClick={onClick}
      title={title}
    >
      <AppIcon icon={Trash2} size={15} strokeWidth={2} />
    </Button>
  );
}

export function VehiclesPanel() {
  const { vehicles, removeVehicle, canManage } = useFleet();
  return (
    <FleetPanel
      title="Registered Fleet Vehicles"
      description="Vehicles authorized to dispense fuel at assigned station branches."
      addLabel="Add Vehicle"
      modal="vehicle"
      emptyIcon={Car}
      emptyText="No vehicles registered in your fleet yet."
      emptyAddLabel="Add First Vehicle"
      isEmpty={vehicles.length === 0}
    >
      <table className="w-full text-xs">
        <thead>
          <tr className="border-b border-border text-muted-foreground text-left">
            <th className="py-2.5 px-3">Plate Number</th>
            <th className="py-2.5 px-3">Make / Model</th>
            <th className="py-2.5 px-3">Fuel Type</th>
            <th className="py-2.5 px-3">Tank Capacity</th>
            <th className="py-2.5 px-3">Daily Limit</th>
            <th className="py-2.5 px-3 text-right">Actions</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border/40">
          {vehicles.map((v) => (
            <tr key={v.id} className="hover:bg-muted/30 transition-colors">
              <td className="py-3 px-3 font-mono font-bold text-foreground">{v.plateNumber}</td>
              <td className="py-3 px-3 text-foreground">{v.makeModel || "—"}</td>
              <td className="py-3 px-3">
                <Badge variant="outline" className="text-xs font-mono border-border bg-muted/50">
                  {v.fuelType}
                </Badge>
              </td>
              <td className="py-3 px-3 font-mono">{v.tankCapacity} Liters</td>
              <td className="py-3 px-3 font-mono">{v.dailyLimitLiters ? `${v.dailyLimitLiters} L` : "None"}</td>
              <td className="py-3 px-3 text-right">
                {canManage ? <RemoveButton title="Remove vehicle" onClick={() => removeVehicle(v.id)} /> : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </FleetPanel>
  );
}

export function DriversPanel() {
  const { drivers, removeDriver, canManage } = useFleet();
  return (
    <FleetPanel
      title="Authorized Fleet Drivers"
      description="Personnel permitted to collect fuel on behalf of your company."
      addLabel="Add Driver"
      modal="driver"
      emptyIcon={Users}
      emptyText="No drivers registered yet."
      emptyAddLabel="Add First Driver"
      isEmpty={drivers.length === 0}
    >
      <table className="w-full text-xs">
        <thead>
          <tr className="border-b border-border text-muted-foreground text-left">
            <th className="py-2.5 px-3">Driver Name</th>
            <th className="py-2.5 px-3">Phone Number</th>
            <th className="py-2.5 px-3">License / Staff ID</th>
            <th className="py-2.5 px-3 text-right">Actions</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border/40">
          {drivers.map((d) => (
            <tr key={d.id} className="hover:bg-muted/30 transition-colors">
              <td className="py-3 px-3 font-semibold text-foreground">{d.fullName}</td>
              <td className="py-3 px-3 font-mono">{d.phone}</td>
              <td className="py-3 px-3 font-mono">{d.licenseNumber || "—"}</td>
              <td className="py-3 px-3 text-right">
                {canManage ? <RemoveButton title="Remove driver" onClick={() => removeDriver(d.id)} /> : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </FleetPanel>
  );
}
