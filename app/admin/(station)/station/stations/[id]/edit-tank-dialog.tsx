"use client";

/* eslint-disable @typescript-eslint/no-explicit-any -- input change events come from FormattedNumberInput */
import type { FormEventHandler } from "react";
import { Controller } from "react-hook-form";
import { AlertCircle, Droplet, Flame, Lock, Pencil } from "lucide-react";

import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FormField, TextInput } from "@/components/form-field";
import { FormattedNumberInput } from "@/components/ui/formatted-number-input";
import { PRODUCT_OPTIONS } from "./tank-forms";
import { DialogActions, TankReadingsFields } from "./tank-pump-dialogs";
import type { TankForms } from "./tank-dialogs-provider";

function LockedLabel({ text, locked, note }: { text: string; locked: boolean; note: string }) {
  return (
    <div className="flex items-center justify-between">
      <span>{text}</span>
      {locked && (
        <span className="text-xs text-amber-600 dark:text-amber-400 flex items-center gap-1 font-normal">
          <Lock className="size-3" /> {note}
        </span>
      )}
    </div>
  );
}

export function EditTankDialog({
  form,
  tankName,
  hasRecords,
  apiError,
  onClose,
  onSubmit,
}: {
  form: TankForms["editTankForm"];
  tankName: string;
  hasRecords: boolean;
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
            <Pencil className="size-5 text-primary" />
            Edit Tank Information
          </DialogTitle>
          <DialogDescription className="text-xs">Update parameters and details for {tankName}.</DialogDescription>
        </DialogHeader>

        {hasRecords && (
          <div className="rounded-lg border border-amber-500/20 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-300 flex items-start gap-2.5">
            <AlertCircle className="size-4 shrink-0 text-amber-600 dark:text-amber-400 mt-0.5" />
            <div className="space-y-0.5">
              <p className="font-semibold">Protected Tank Records</p>
              <p className="text-xs text-amber-700/90 dark:text-amber-300/80 leading-relaxed">
                Product type and current stock are locked because this tank has operational records (pumps, dippings, or stock ledger entries).
              </p>
            </div>
          </div>
        )}

        <form onSubmit={onSubmit} className="space-y-4 pt-2">
          <FormField label="Tank Name" htmlFor="et_name" error={errors.name?.message}>
            <TextInput id="et_name" placeholder="e.g. PMS Tank 1" {...form.register("name")} />
          </FormField>

          <FormField
            label={<LockedLabel text="Product Type" locked={hasRecords} note="Locked (records exist)" />}
            htmlFor="et_prod"
            error={errors.productType?.message}
          >
            <select
              id="et_prod"
              disabled={hasRecords}
              className="rounded border border-input bg-background text-foreground px-3 py-2 text-sm w-full disabled:opacity-60 disabled:bg-muted/50 disabled:cursor-not-allowed"
              {...form.register("productType")}
            >
              {PRODUCT_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </FormField>

          <div className="grid grid-cols-2 gap-4">
            <FormField label="Liters Capacity" htmlFor="et_cap" error={errors.capacity?.message}>
              <Controller
                name="capacity"
                control={form.control}
                render={({ field }) => (
                  <FormattedNumberInput
                    id="et_cap"
                    placeholder="e.g. 45000"
                    value={field.value as string | number}
                    onChange={(e: any) => field.onChange(e.target.value)}
                    prefixIcon={<Droplet className="w-4 h-4 text-muted-foreground" />}
                  />
                )}
              />
            </FormField>

            <FormField
              label={<LockedLabel text="Current Stock (L)" locked={hasRecords} note="Managed by ops" />}
              htmlFor="et_liters"
              error={errors.currentLiters?.message}
            >
              <Controller
                name="currentLiters"
                control={form.control}
                render={({ field }) => (
                  <FormattedNumberInput
                    id="et_liters"
                    disabled={hasRecords}
                    placeholder="e.g. 15000"
                    value={(field.value ?? "") as string | number}
                    onChange={(e: any) => field.onChange(e.target.value)}
                    prefixIcon={<Flame className="w-4 h-4 text-emerald-500" />}
                    className={hasRecords ? "opacity-60 bg-muted/50 cursor-not-allowed pointer-events-none" : ""}
                  />
                )}
              />
            </FormField>
          </div>

          <TankReadingsFields form={form} idPrefix="et" />

          {apiError && <p className="text-xs text-red-600">{apiError}</p>}

          <DialogActions onClose={onClose} submitting={form.formState.isSubmitting} busyLabel="Saving..." label="Save Changes" />
        </form>
      </DialogContent>
    </Dialog>
  );
}
