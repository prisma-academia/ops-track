"use client";

import { useState, type ChangeEvent } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, Check, ChevronsUpDown, Droplet, Droplets, Lock } from "lucide-react";
import { apiPatch } from "@/lib/client/api";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { FormattedNumberInput } from "@/components/ui/formatted-number-input";
import SpinnerEllipsis from "@/components/spinner-ellipsis";
import {
  buildDeliveryEdit,
  editVariance,
  fmtQtyLocal,
  type DeliveryEditInput,
  type DeliveryRecord,
  type DeliverySummary,
  type EditShortageMode,
} from "./delivery-summary";

export type StationOption = { id: string; name: string; code?: string | null };

const LOCKED = (
  <span className="text-xs font-medium text-amber-600 dark:text-amber-500 flex items-center gap-1">
    <Lock className="w-3 h-3" /> Locked (Received)
  </span>
);

function initialInput(delivery: DeliveryRecord): DeliveryEditInput {
  return {
    litersDespatched: delivery.litersDespatched?.toString() || "",
    stationId: delivery.stationId || delivery.station?.id || "",
    litersReceived: delivery.litersReceived?.toString() || "",
    amountPerLiter: delivery.amountPerLiter?.toString() || "",
    shortageMode: delivery.shortageDeducted === true ? "CONFIRM_SHORTAGE" : "PENDING",
  };
}

/** "Update Delivery Details". The form resets to the saved values each time it opens. */
export function EditDeliveryDialog({
  open,
  onOpenChange,
  delivery,
  summary: s,
  stations,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  delivery: DeliveryRecord;
  summary: DeliverySummary;
  stations: StationOption[];
}) {
  const router = useRouter();
  const [input, setInput] = useState<DeliveryEditInput>(() => ({
    ...initialInput(delivery),
    shortageMode: delivery.shortageDeducted === false ? "PENDING" : "CONFIRM_SHORTAGE",
  }));
  const [stationOpen, setStationOpen] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (patch: Partial<DeliveryEditInput>) => setInput((prev) => ({ ...prev, ...patch }));
  const u = s.volumeUnit;

  const selectedStation =
    stations.find((st) => st.id === input.stationId) ||
    (delivery.station ? { id: delivery.station.id ?? "", name: delivery.station.name, code: delivery.station.code } : null);
  const diff = editVariance(input, delivery.litersDespatched);

  const handleSave = async () => {
    setIsSubmitting(true);
    setError(null);
    const result = buildDeliveryEdit(input, delivery, s);
    if ("error" in result) {
      setError(result.error);
      setIsSubmitting(false);
      return;
    }
    const res = await apiPatch(`/api/tenant/fleet/deliveries/${delivery.id}`, result.payload);
    setIsSubmitting(false);
    if (res.error) {
      setError(res.error.message);
    } else {
      onOpenChange(false);
      router.refresh();
    }
  };

  return (
    <Dialog
      open={open && !s.isTransportFinalized}
      onOpenChange={(next: boolean) => {
        if (isSubmitting || s.isTransportFinalized) return;
        onOpenChange(next);
        if (next) {
          setInput(initialInput(delivery));
          setError(null);
        }
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Update Delivery Details</DialogTitle>
        </DialogHeader>
        <div className="space-y-4 py-4">
          {(delivery.station || stations.length > 0) && (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label htmlFor="stationId">Station</Label>
                {s.isReceived && LOCKED}
              </div>
              {s.isReceived ? (
                <div className="p-2.5 rounded-lg border bg-muted/40 flex items-center justify-between text-sm">
                  <span className="font-medium text-foreground">
                    {delivery.station?.name || selectedStation?.name || "Station"}
                    {(delivery.station?.code || selectedStation?.code) && ` (${delivery.station?.code || selectedStation?.code})`}
                  </span>
                  <Lock className="w-3.5 h-3.5 text-muted-foreground" />
                </div>
              ) : (
                <Popover open={stationOpen} onOpenChange={setStationOpen}>
                  <PopoverTrigger asChild>
                    <Button type="button" variant="outline" id="stationId" className="w-full justify-between font-normal text-left">
                      <span className="truncate">
                        {selectedStation ? `${selectedStation.name}${selectedStation.code ? ` (${selectedStation.code})` : ""}` : "Select station..."}
                      </span>
                      <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent className="w-[var(--radix-popover-trigger-width)] p-0" align="start">
                    <Command>
                      <CommandInput placeholder="Search station..." />
                      <CommandList className="max-h-[200px] overflow-y-auto">
                        <CommandEmpty>No station found.</CommandEmpty>
                        <CommandGroup>
                          {stations.map((st) => (
                            <CommandItem
                              key={st.id}
                              value={`${st.name} ${st.code || ""} ${st.id}`.toLowerCase()}
                              onSelect={() => {
                                set({ stationId: st.id });
                                setStationOpen(false);
                              }}
                            >
                              <div className="flex flex-col text-left">
                                <span className="font-semibold text-sm">{st.name}</span>
                                {st.code && <span className="text-xs text-muted-foreground mt-0.5">Code: {st.code}</span>}
                              </div>
                              {input.stationId === st.id && <Check className="ml-auto h-4 w-4 text-primary" />}
                            </CommandItem>
                          ))}
                        </CommandGroup>
                      </CommandList>
                    </Command>
                  </PopoverContent>
                </Popover>
              )}
              {s.isReceived && <p className="text-xs text-muted-foreground">Station cannot be changed after delivery has been received.</p>}
            </div>
          )}

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label htmlFor="litersDespatched">Dispatch Volume ({u})</Label>
              {s.isReceived ? (
                LOCKED
              ) : s.maxAvailableVolume !== null ? (
                <span className="text-xs font-medium text-muted-foreground">
                  Available: <strong className="text-foreground">{fmtQtyLocal(s.maxAvailableVolume)} {u}</strong>
                </span>
              ) : null}
            </div>
            <FormattedNumberInput
              id="litersDespatched"
              min="0"
              value={input.litersDespatched}
              onChange={(e: ChangeEvent<HTMLInputElement>) => {
                set({ litersDespatched: e.target.value });
                if (error) setError(null);
              }}
              disabled={s.isReceived}
              prefixIcon={<Droplets className="w-4 h-4 text-muted-foreground" />}
            />
            {s.isReceived ? (
              <p className="text-xs text-muted-foreground">Dispatch volume cannot be modified after delivery has been received.</p>
            ) : s.maxAvailableVolume !== null ? (
              <p className="text-xs text-muted-foreground">
                Truck loaded capacity: {fmtQtyLocal(s.carried)} {u} (Max available for this delivery: {fmtQtyLocal(s.maxAvailableVolume)} {u})
              </p>
            ) : null}
          </div>

          {delivery.station ? (
            <div className="space-y-2">
              <Label>Liters Received</Label>
              <div className="text-xs text-muted-foreground p-3 border border-dashed rounded-lg bg-muted/20">
                Volume received must be logged by the station via Waybill Delivery.
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="space-y-2">
                <Label htmlFor="litersReceived">Liters Received</Label>
                <FormattedNumberInput
                  id="litersReceived"
                  min="0"
                  value={input.litersReceived}
                  onChange={(e: ChangeEvent<HTMLInputElement>) => set({ litersReceived: e.target.value })}
                  prefixIcon={<Droplet className="w-4 h-4 text-muted-foreground" />}
                />
              </div>
              {diff !== null && <ShortageChoice diff={diff} unit={u} mode={input.shortageMode} onMode={(m) => set({ shortageMode: m })} summary={s} />}
            </div>
          )}

          <div className="space-y-2">
            <Label htmlFor="amountPerLiter">Price per {u === "KG" ? "KG" : "Litre"} (₦)</Label>
            <FormattedNumberInput
              id="amountPerLiter"
              min="0"
              value={input.amountPerLiter}
              onChange={(e: ChangeEvent<HTMLInputElement>) => set({ amountPerLiter: e.target.value })}
              prefixText="₦"
            />
          </div>

          {error && <p className="text-sm text-destructive">{error}</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={isSubmitting}>Cancel</Button>
          <Button onClick={handleSave} disabled={isSubmitting}>{isSubmitting ? <SpinnerEllipsis /> : "Save Changes"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** How to treat litres the client did not receive, and who pays for them. */
function ShortageChoice({ diff, unit, mode, onMode, summary: s }: { diff: number; unit: string; mode: EditShortageMode; onMode: (m: EditShortageMode) => void; summary: DeliverySummary }) {
  const litres = `${diff.toLocaleString()} ${unit}`;
  return (
    <div className="space-y-2.5 p-3 rounded-lg border bg-muted/20 text-xs">
      <div className="space-y-1.5">
        <Label htmlFor="editShortageMode" className="text-xs font-semibold">Variance ({litres})</Label>
        <Select value={mode} onValueChange={(val: EditShortageMode) => onMode(val)}>
          <SelectTrigger id="editShortageMode" className="w-full text-xs h-9 bg-card">
            <SelectValue placeholder="How to treat unreceived volume" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="PENDING" className="text-xs">Pending receipt (on truck / awaiting delivery)</SelectItem>
            <SelectItem value="CONFIRM_SHORTAGE" className="text-xs">Confirm deductible shortage</SelectItem>
            <SelectItem value="SHORTAGE_WAIVE" className="text-xs">Transit loss — waive charge (company absorbs)</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {mode === "PENDING" && (
        <div className="p-2.5 rounded-md border border-blue-500/20 bg-blue-500/10 text-xs space-y-1 text-blue-950 dark:text-blue-200">
          <p className="text-muted-foreground leading-normal">
            {litres} stays pending until the client receives more. No supplier or transporter charge applies.
          </p>
        </div>
      )}

      {mode === "CONFIRM_SHORTAGE" && (
        <div className="p-2.5 rounded-md border border-rose-500/20 bg-rose-500/10 text-xs space-y-1 text-rose-950 dark:text-rose-200">
          {s.shortageParty === "UNCONFIGURED" ? (
            <p className="flex items-center gap-1.5 font-medium">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              Set supplier type (Local or Depot) before confirming this shortage.
            </p>
          ) : s.shortageParty === "SUPPLIER" ? (
            <p className="text-muted-foreground leading-normal">
              {litres} is deducted from the supplier amount (local supplier)
              {s.purchaseRate > 0 ? `: ₦${(diff * s.purchaseRate).toLocaleString()}` : ""}
              . The supplier bill uses the litres received. The transporter fee is not reduced.
            </p>
          ) : (
            <p className="text-muted-foreground leading-normal">
              {litres} is deducted from the transporter (depot supplier)
              {s.shortageChargeRate > 0 ? `: ₦${(diff * s.shortageChargeRate).toLocaleString()}` : ""}
              . The supplier bill is not reduced.
            </p>
          )}
        </div>
      )}

      {mode === "SHORTAGE_WAIVE" && (
        <div className="p-2.5 rounded-md border border-amber-500/20 bg-amber-500/10 text-xs space-y-1 text-amber-950 dark:text-amber-200">
          <p className="text-muted-foreground leading-normal">
            The {litres} variance is recorded without charging the supplier or transporter.
          </p>
        </div>
      )}
    </div>
  );
}
