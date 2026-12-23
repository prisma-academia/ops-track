"use client";

/* eslint-disable @typescript-eslint/no-explicit-any -- tank rows are the serialised Prisma station */
import { createContext, useContext, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Plus } from "lucide-react";

import { Button } from "@/components/ui/button";
import { apiPatch, apiPost } from "@/lib/client/api";
import {
  AddPumpSchema,
  AddTankSchema,
  EMPTY_PUMP_VALUES,
  EMPTY_TANK_VALUES,
  EditTankSchema,
  capacityBelowStockError,
  editTankPayload,
  nextPumpName,
  nextTankName,
  nozzleNames,
  tankHasRecords,
} from "./tank-forms";
import { AddPumpDialog, AddTankDialog } from "./tank-pump-dialogs";
import { EditTankDialog } from "./edit-tank-dialog";

type DialogKind = "add-tank" | "add-pump" | "edit-tank";

type TankDialogsApi = {
  openAddTank: () => void;
  openAddPump: () => void;
  openEditTank: (tank: any, e?: React.MouseEvent) => void;
};

const TankDialogsContext = createContext<TankDialogsApi | null>(null);

function useTankDialogs() {
  const api = useContext(TankDialogsContext);
  if (!api) throw new Error("useTankDialogs must be used inside TankDialogsProvider");
  return api;
}

export function useTankForms() {
  const tankForm = useForm({ resolver: zodResolver(AddTankSchema), defaultValues: EMPTY_TANK_VALUES });
  const editTankForm = useForm({ resolver: zodResolver(EditTankSchema), defaultValues: EMPTY_TANK_VALUES });
  const pumpForm = useForm({ resolver: zodResolver(AddPumpSchema), defaultValues: EMPTY_PUMP_VALUES });
  return { tankForm, editTankForm, pumpForm };
}

export type TankForms = ReturnType<typeof useTankForms>;

/**
 * Client island around the tank overview: owns the add tank, add pump and
 * edit tank dialogs so the server-rendered tank grid only needs buttons.
 */
export function TankDialogsProvider({
  station,
  canEditTank,
  children,
}: {
  station: any;
  canEditTank: boolean;
  children: ReactNode;
}) {
  const router = useRouter();
  const [activeDialog, setActiveDialog] = useState<DialogKind | null>(null);
  const [apiError, setApiError] = useState<string | null>(null);
  const [nozzleCount, setNozzleCount] = useState(1);
  const [editingTank, setEditingTank] = useState<any | null>(null);
  const forms = useTankForms();
  const { tankForm, editTankForm, pumpForm } = forms;

  const closeDialog = () => {
    setActiveDialog(null);
    setApiError(null);
    setNozzleCount(1);
    setEditingTank(null);
    tankForm.reset(EMPTY_TANK_VALUES);
    editTankForm.reset(EMPTY_TANK_VALUES);
    pumpForm.reset(EMPTY_PUMP_VALUES);
    router.refresh();
  };

  const submitTo = async (send: () => Promise<{ error?: { message: string } | null }>) => {
    setApiError(null);
    const res = await send();
    if (res.error) setApiError(res.error.message);
    else closeDialog();
  };

  const handleAddTank = tankForm.handleSubmit((values) =>
    submitTo(() => apiPost(`/api/tenant/stations/${station.id}/tanks`, { ...values, stationId: station.id })),
  );

  const handleAddPump = pumpForm.handleSubmit((values) =>
    submitTo(() => apiPost(`/api/tenant/stations/${station.id}/pumps`, { ...values, stationId: station.id })),
  );

  const editingHasRecords = editingTank ? tankHasRecords(editingTank, station.pumps) : false;

  const handleEditTank = editTankForm.handleSubmit(async (values) => {
    if (!editingTank || !canEditTank) return;
    setApiError(null);
    const capacityError = capacityBelowStockError(values.capacity, editingTank.currentLiters);
    if (capacityError) {
      setApiError(capacityError);
      return;
    }
    await submitTo(() =>
      apiPatch(`/api/tenant/stations/${station.id}/tanks/${editingTank.id}`, editTankPayload(values, editingHasRecords)),
    );
  });

  const handleNozzleCountChange = (count: number) => {
    setNozzleCount(count);
    pumpForm.setValue("nozzles", nozzleNames(count), { shouldValidate: true });
  };

  const api: TankDialogsApi = {
    openAddTank: () => {
      tankForm.reset({ ...EMPTY_TANK_VALUES, name: nextTankName(station.tanks?.length || 0) });
      setActiveDialog("add-tank");
    },
    openAddPump: () => {
      pumpForm.reset({ ...EMPTY_PUMP_VALUES, name: nextPumpName(station.pumps?.length || 0), tankId: station.tanks?.[0]?.id || "" });
      setActiveDialog("add-pump");
    },
    openEditTank: (tank, e) => {
      if (!canEditTank) return;
      if (e) {
        e.preventDefault();
        e.stopPropagation();
      }
      setEditingTank(tank);
      editTankForm.reset({
        name: tank.name || "",
        productType: tank.productType || "PMS",
        capacity: tank.capacity != null ? String(tank.capacity) : ("" as any),
        currentLiters: tank.currentLiters != null ? String(tank.currentLiters) : ("" as any),
        waterLevel: tank.waterLevel != null ? String(tank.waterLevel) : null,
        temperature: tank.temperature != null ? String(tank.temperature) : null,
      } as any);
      setActiveDialog("edit-tank");
    },
  };

  return (
    <TankDialogsContext.Provider value={api}>
      {children}
      {activeDialog === "add-tank" && (
        <AddTankDialog form={tankForm} apiError={apiError} onClose={closeDialog} onSubmit={handleAddTank} />
      )}
      {activeDialog === "add-pump" && (
        <AddPumpDialog
          form={pumpForm}
          tanks={station.tanks}
          nozzleCount={nozzleCount}
          onNozzleCountChange={handleNozzleCountChange}
          apiError={apiError}
          onClose={closeDialog}
          onSubmit={handleAddPump}
        />
      )}
      {activeDialog === "edit-tank" && editingTank && canEditTank && (
        <EditTankDialog
          form={editTankForm}
          tankName={editingTank.name}
          hasRecords={editingHasRecords}
          apiError={apiError}
          onClose={closeDialog}
          onSubmit={handleEditTank}
        />
      )}
    </TankDialogsContext.Provider>
  );
}

/** Opens the add tank or add pump dialog; rendered inside the server tank overview. */
export function OpenTankDialogButton({ kind, variant }: { kind: "add-tank" | "add-pump"; variant: "toolbar" | "empty" }) {
  const { openAddTank, openAddPump } = useTankDialogs();
  const onClick = kind === "add-tank" ? openAddTank : openAddPump;
  if (variant === "empty") {
    return (
      <Button onClick={onClick} className="gap-2 shadow-xs text-xs h-9">
        <Plus size={15} />
        Add Storage Tank
      </Button>
    );
  }
  return (
    <Button size="sm" variant="outline" onClick={onClick} className="h-8 gap-1.5 text-xs">
      <Plus size={14} className="text-primary" />
      {kind === "add-tank" ? "Add Tank" : "Add Pump"}
    </Button>
  );
}
