"use client";

/* eslint-disable @typescript-eslint/no-explicit-any -- vehicle and driver rows are the serialised Prisma rows */
import { createContext, useContext, useState, type ReactNode } from "react";

import { apiDelete } from "@/lib/client/api";
import { prependUnique } from "./client-dashboard-model";
import { DriverModal, TopUpModal, VehicleModal } from "./client-dashboard-modals";

export type FleetModal = "top-up" | "vehicle" | "driver";

type FleetApi = {
  vehicles: any[];
  drivers: any[];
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
  children,
}: {
  initialVehicles: any[];
  initialDrivers: any[];
  billingModel: string;
  children: ReactNode;
}) {
  const [vehicles, setVehicles] = useState<any[]>(initialVehicles);
  const [drivers, setDrivers] = useState<any[]>(initialDrivers);
  const [modal, setModal] = useState<FleetModal | null>(null);
  const close = () => setModal(null);

  const api: FleetApi = {
    vehicles,
    drivers,
    openModal: setModal,
    removeVehicle: async (vehicleId) => {
      if (!confirm("Are you sure you want to remove this vehicle from your active fleet?")) return;
      const res = await apiDelete(`/api/client/vehicles/${vehicleId}`);
      if (!res.error) setVehicles(vehicles.filter((v) => v.id !== vehicleId));
      else alert(res.error.message);
    },
    removeDriver: async (driverId) => {
      if (!confirm("Are you sure you want to remove this driver from your account?")) return;
      const res = await apiDelete(`/api/client/drivers/${driverId}`);
      if (!res.error) setDrivers(drivers.filter((d) => d.id !== driverId));
      else alert(res.error.message);
    },
  };

  return (
    <FleetContext.Provider value={api}>
      {children}
      {/* Always mounted so a half-filled form survives closing and reopening. */}
      <TopUpModal open={modal === "top-up"} onClose={close} billingModel={billingModel} />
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
    </FleetContext.Provider>
  );
}

/** Live vehicle or driver count, for the server-rendered header and cards. */
export function FleetCount({ kind }: { kind: "vehicles" | "drivers" }) {
  const { vehicles, drivers } = useFleet();
  return <>{kind === "vehicles" ? vehicles.length : drivers.length}</>;
}
