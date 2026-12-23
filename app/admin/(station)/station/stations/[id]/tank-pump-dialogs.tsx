"use client";

/* eslint-disable @typescript-eslint/no-explicit-any -- input change events come from FormattedNumberInput */
import type { FormEventHandler } from "react";
import { Controller } from "react-hook-form";
import { Droplet, Flame, Fuel } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FormField, TextInput } from "@/components/form-field";
import { FormattedNumberInput } from "@/components/ui/formatted-number-input";
import SpinnerEllipsis from "@/components/spinner-ellipsis";
import { PRODUCT_OPTIONS } from "./tank-forms";
import type { TankForms } from "./tank-dialogs-provider";

type TankFormApi = TankForms["tankForm"] | TankForms["editTankForm"];

/** Water level and temperature fields, shared by the add and edit tank dialogs. */
export function TankReadingsFields({ form, idPrefix }: { form: TankFormApi; idPrefix: "t" | "et" }) {
  const f = form as TankForms["tankForm"];
  return (
    <div className="grid grid-cols-2 gap-4">
      <FormField label="Water level (L, optional)" htmlFor={`${idPrefix}_water`} error={f.formState.errors.waterLevel?.message}>
        <Controller
          name="waterLevel"
          control={f.control}
          render={({ field }) => (
            <FormattedNumberInput
              id={`${idPrefix}_water`}
              placeholder="e.g. 12"
              value={(field.value ?? "") as string | number}
              onChange={(e: any) => field.onChange(e.target.value)}
            />
          )}
        />
      </FormField>
      <FormField label="Temperature (°C, optional)" htmlFor={`${idPrefix}_temp`} error={f.formState.errors.temperature?.message}>
        <Controller
          name="temperature"
          control={f.control}
          render={({ field }) => (
            <FormattedNumberInput
              id={`${idPrefix}_temp`}
              placeholder="e.g. 28"
              value={(field.value ?? "") as string | number}
              onChange={(e: any) => field.onChange(e.target.value)}
            />
          )}
        />
      </FormField>
    </div>
  );
}

export function DialogActions({ onClose, submitting, busyLabel, label }: { onClose: () => void; submitting: boolean; busyLabel: string; label: string }) {
  return (
    <DialogFooter className="pt-4">
      <Button type="button" variant="outline" onClick={onClose} disabled={submitting}>Cancel</Button>
      <Button type="submit" disabled={submitting} className="gap-2">
        {submitting ? <><SpinnerEllipsis /><span>{busyLabel}</span></> : label}
      </Button>
    </DialogFooter>
  );
}

export function AddTankDialog({
  form,
  apiError,
  onClose,
  onSubmit,
}: {
  form: TankForms["tankForm"];
  apiError: string | null;
  onClose: () => void;
  onSubmit: FormEventHandler<HTMLFormElement>;
}) {
  const errors = form.formState.errors;
  return (
    <Dialog open={true} onOpenChange={onClose}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Droplet className="size-5 text-primary" />
            Add Storage Tank
          </DialogTitle>
          <DialogDescription className="text-xs">Configure a new fuel storage tank for this station.</DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} className="space-y-4 pt-2">
          <FormField label="Tank Name" htmlFor="t_name" error={errors.name?.message}>
            <TextInput id="t_name" placeholder="e.g. PMS Tank 1" {...form.register("name")} />
          </FormField>

          <FormField label="Product Type" htmlFor="t_prod" error={errors.productType?.message}>
            <select id="t_prod" className="rounded border border-input bg-background text-foreground px-3 py-2 text-sm w-full" {...form.register("productType")}>
              {PRODUCT_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </FormField>

          <div className="grid grid-cols-2 gap-4">
            <FormField label="Liters Capacity" htmlFor="t_cap" error={errors.capacity?.message}>
              <Controller
                name="capacity"
                control={form.control}
                render={({ field }) => (
                  <FormattedNumberInput
                    id="t_cap"
                    placeholder="e.g. 45000"
                    value={field.value as string | number}
                    onChange={(e: any) => field.onChange(e.target.value)}
                    prefixIcon={<Droplet className="w-4 h-4 text-muted-foreground" />}
                  />
                )}
              />
            </FormField>

            <FormField label="Initial Stock (L, optional)" htmlFor="t_init" error={errors.currentLiters?.message}>
              <Controller
                name="currentLiters"
                control={form.control}
                render={({ field }) => (
                  <FormattedNumberInput
                    id="t_init"
                    placeholder="e.g. 15000"
                    value={(field.value ?? "") as string | number}
                    onChange={(e: any) => field.onChange(e.target.value)}
                    prefixIcon={<Flame className="w-4 h-4 text-emerald-500" />}
                  />
                )}
              />
            </FormField>
          </div>

          <TankReadingsFields form={form} idPrefix="t" />

          {apiError && <p className="text-xs text-red-600">{apiError}</p>}

          <DialogActions onClose={onClose} submitting={form.formState.isSubmitting} busyLabel="Creating..." label="Create Tank" />
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function AddPumpDialog({
  form,
  tanks,
  nozzleCount,
  onNozzleCountChange,
  apiError,
  onClose,
  onSubmit,
}: {
  form: TankForms["pumpForm"];
  tanks: { id: string; name: string; productType: string }[];
  nozzleCount: number;
  onNozzleCountChange: (count: number) => void;
  apiError: string | null;
  onClose: () => void;
  onSubmit: FormEventHandler<HTMLFormElement>;
}) {
  const errors = form.formState.errors;
  return (
    <Dialog open={true} onOpenChange={onClose}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Fuel className="size-5 text-primary" />
            Add Dispenser / Pump
          </DialogTitle>
          <DialogDescription className="text-xs">Add a fuel dispenser pump and assign which tank it draws from.</DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} className="space-y-4 pt-2">
          <FormField label="Pump Name" htmlFor="p_name" error={errors.name?.message}>
            <TextInput id="p_name" placeholder="e.g. Pump 1" {...form.register("name")} />
          </FormField>

          <FormField label="Draws From Tank" htmlFor="p_tank" error={errors.tankId?.message}>
            <select id="p_tank" className="rounded border border-input bg-background text-foreground px-3 py-2 text-sm w-full" {...form.register("tankId")}>
              <option value="">Select tank...</option>
              {tanks.map((t) => (
                <option key={t.id} value={t.id}>{t.name} ({t.productType})</option>
              ))}
            </select>
          </FormField>

          <FormField label="Number of Nozzles" htmlFor="p_nozzle_count" error={errors.nozzles?.message}>
            <select
              id="p_nozzle_count"
              className="rounded border border-input bg-background text-foreground px-3 py-2 text-sm w-full font-medium"
              value={nozzleCount}
              onChange={(e) => onNozzleCountChange(Number(e.target.value))}
            >
              <option value={1}>1 Nozzle</option>
              <option value={2}>2 Nozzles</option>
              <option value={3}>3 Nozzles</option>
              <option value={4}>4 Nozzles</option>
            </select>
          </FormField>

          {apiError && <p className="text-xs text-red-600">{apiError}</p>}

          <DialogActions onClose={onClose} submitting={form.formState.isSubmitting} busyLabel="Creating..." label="Create Pump" />
        </form>
      </DialogContent>
    </Dialog>
  );
}
