"use client";

/* eslint-disable @typescript-eslint/no-explicit-any -- vehicle and driver rows are the serialised Prisma rows */
import { createContext, useContext, useState, type ReactNode } from "react";

import { apiDelete } from "@/lib/client/api";
import { prependUnique } from "./client-dashboard-model";
import { DriverModal, TopUpModal, VehicleModal } from "./client-dashboard-modals";
import { useConfirm } from "@/components/ds";
import { toast } from "sonner";

export type FleetModal = "top-up" | "vehicle" | "driver";

type FleetApi = {
  vehicles: any[];
  drivers: any[];
  /** COM-003: OWNER and ADMIN may add or remove vehicles and drivers; FINANCE and VIEWER only read. */
  canManage: boolean;
  openModal: (modal: FleetModal) => void;
  removeVehicle: (vehicleId: string) => Promise<void>;
  removeDriver: (driverId: string) => Promise<void>;
};

const FleetContext = createContext<FleetApi | null>(null);

export function useFleet() {
  const api = useContext(FleetContext);
  if (!api) throw new Error("useFleet must be used inside FleetProvider");
  return api;
}

/**
 * Client island: vehicles and drivers live here so adding or removing one
 * updates the counts, tabs and lists at once, without a page reload.
 */
export function FleetProvider({
  initialVehicles,
  initialDrivers,
  billingModel,
  canManage = true,
  children,
}: {
  initialVehicles: any[];
  initialDrivers: any[];
  billingModel: string;
  canManage?: boolean;
  children: ReactNode;
}) {
  const [vehicles, setVehicles] = useState<any[]>(initialVehicles);
  const [drivers, setDrivers] = useState<any[]>(initialDrivers);
  const [modal, setModal] = useState<FleetModal | null>(null);
  const close = () => setModal(null);
  const [confirm, confirmDialog] = useConfirm();

  const api: FleetApi = {
    vehicles,
    drivers,
    canManage,
    // Read-only roles never open the fleet forms (the server refuses them too).
    openModal: (m) => setModal(!canManage && m !== "top-up" ? null : m),
    removeVehicle: async (vehicleId) => {
      if (!canManage) return;
      if (!(await confirm({ title: "Remove this vehicle from your fleet?", description: "Drivers can no longer fuel it on your account.", confirmLabel: "Remove vehicle", destructive: true }))) return;
      const res = await apiDelete(`/api/client/vehicles/${vehicleId}`);
      if (!res.error) setVehicles(vehicles.filter((v) => v.id !== vehicleId));
      else toast.error(res.error.message);
    },
    removeDriver: async (driverId) => {
      if (!canManage) return;
      if (!(await confirm({ title: "Remove this driver from your account?", description: "They can no longer fuel on your account.", confirmLabel: "Remove driver", destructive: true }))) return;
      const res = await apiDelete(`/api/client/drivers/${driverId}`);
      if (!res.error) setDrivers(drivers.filter((d) => d.id !== driverId));
      else toast.error(res.error.message);
    },
  };

  return (
    <FleetContext.Provider value={api}>
      {children}
      {confirmDialog}
      {/* Always mounted so a half-filled form survives closing and reopening. */}
      <TopUpModal open={modal === "top-up"} onClose={close} billingModel={billingModel} />
      {canManage ? (
        <>
          <VehicleModal
            open={modal === "vehicle"}
            onClose={close}
            onSaved={(vehicle) => {
              setVehicles((list) => prependUnique(list, vehicle));
              close();
            }}
          />
          <DriverModal
            open={modal === "driver"}
            onClose={close}
            onSaved={(driver) => {
              setDrivers((list) => prependUnique(list, driver));
              close();
            }}
          />
        </>
      ) : null}
    </FleetContext.Provider>
  );
}

/** Live vehicle or driver count, for the server-rendered header and cards. */
export function FleetCount({ kind }: { kind: "vehicles" | "drivers" }) {
  const { vehicles, drivers } = useFleet();
  return <>{kind === "vehicles" ? vehicles.length : drivers.length}</>;
}
