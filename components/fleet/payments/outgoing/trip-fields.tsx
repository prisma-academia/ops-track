"use client";

import { useState } from "react";
import { Check, ChevronsUpDown, Route, Split } from "lucide-react";
import type { TransportFeeLeg } from "@/lib/generated/prisma/client";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { FieldIcon } from "@/components/fleet/payments/payment-method-options";
import {
  feeLegKey,
  formatVolumeAndFee,
  getDeliveryVolumeAndFee,
  getTransportLabelParts,
  type ExpenseCategory,
  type MetaTransport,
  type OutgoingFormData,
  type SetFormData,
} from "./outgoing-payment-helpers";

const WIDE = { width: "var(--radix-popover-trigger-width)" };

/** "Select Transport Trip": picking a trip fills its transporter, truck and order. */
export function TransportTripField({
  category,
  formData,
  setFormData,
  options,
  selected,
  onTripChanged,
}: {
  category: ExpenseCategory;
  formData: OutgoingFormData;
  setFormData: SetFormData;
  options: MetaTransport[];
  selected: MetaTransport | null | undefined;
  onTripChanged: () => void;
}) {
  const [open, setOpen] = useState(false);
  const label = selected
    ? (() => {
        const { ref, transporter, truck, destination } = getTransportLabelParts(selected);
        return `${ref} • ${transporter} • ${truck} • ${destination}`;
      })()
    : "Select Transport Trip...";

  return (
    <div className="space-y-2 flex flex-col justify-end md:col-span-2">
      <Label>Select Transport Trip {category === "TRANSPORT_FEE" ? "*" : "(Optional)"}</Label>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild className="w-full">
          <Button variant="outline" role="combobox" aria-expanded={open} className="w-full justify-between font-normal text-left h-auto py-2">
            <span className="flex min-w-0 items-center gap-2 pr-4">
              <FieldIcon icon={Route} />
              <span className="truncate">{label}</span>
            </span>
            <ChevronsUpDown className="h-4 w-4 shrink-0 opacity-50" />
          </Button>
        </PopoverTrigger>
        <PopoverContent className="p-0" style={WIDE} align="start">
          <Command>
            <CommandInput placeholder="Search transport by ref, transporter, truck, destination..." />
            <CommandList>
              <CommandEmpty>{category === "TRANSPORT_FEE" ? "No trips with unpaid transport fees." : "No transports found."}</CommandEmpty>
              <CommandGroup>
                {options.map((t) => {
                  const { ref, transporter, truck, destination, volume } = getTransportLabelParts(t);
                  return (
                    <CommandItem
                      key={t.id}
                      value={`${t.id} ${ref} ${transporter} ${truck} ${destination} ${t.isOneTime ? "one-time" : ""}`.toLowerCase()}
                      onSelect={() => {
                        // Picking the selected trip again clears it.
                        setFormData(
                          formData.transportId === t.id
                            ? { ...formData, transportId: "", transporterId: "", truckId: "", orderId: "", amount: "" }
                            : { ...formData, transportId: t.id, transporterId: t.transporterId || "", truckId: t.truckId || "", orderId: t.orderId || "", amount: "" }
                        );
                        onTripChanged();
                        setOpen(false);
                      }}
                    >
                      <Check className={cn("mr-2 h-4 w-4 shrink-0", formData.transportId === t.id ? "opacity-100" : "opacity-0")} />
                      <div className="flex flex-col text-left">
                        <span className="font-semibold text-sm">{ref} • {destination}</span>
                        <span className="text-xs text-muted-foreground mt-0.5">{transporter} • {truck} {volume ? `• ${volume}` : ""}</span>
                      </div>
                    </CommandItem>
                  );
                })}
              </CommandGroup>
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
    </div>
  );
}

type FeeLegOption = { feeLeg: TransportFeeLeg; deliveryId?: string; label: string; remaining: number };

/** "Transport Fee Leg *": which unpaid part of the trip this payment covers. */
export function FeeLegField({
  legs,
  transport,
  selectionKey,
  hasTransport,
  onSelect,
}: {
  legs: FeeLegOption[];
  transport: MetaTransport | null | undefined;
  selectionKey: string;
  hasTransport: boolean;
  onSelect: (feeLeg: TransportFeeLeg, deliveryId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const deliveryOf = (id?: string) => (id ? transport?.deliveries?.find((d) => d.id === id) : null);

  const triggerLabel = (() => {
    if (!selectionKey) return hasTransport ? "Select fee leg..." : "Select transport first";
    const selected = legs.find((l) => feeLegKey(l.feeLeg, l.deliveryId) === selectionKey);
    if (!selected) return "Select fee leg...";
    if (selected.feeLeg === "FULL_TRIP") return "Full Trip";
    const delivery = deliveryOf(selected.deliveryId);
    if (!delivery) return selected.label;
    const { liters, amount } = getDeliveryVolumeAndFee(delivery);
    const extra = formatVolumeAndFee(liters, amount);
    return extra ? `${selected.label} • ${extra}` : selected.label;
  })();

  return (
    <div className="space-y-2 flex flex-col justify-end md:col-span-2">
      <Label>Transport Fee Leg *</Label>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild className="w-full">
          <Button variant="outline" role="combobox" aria-expanded={open} className="w-full justify-between font-normal text-left h-auto py-2">
            <span className="flex min-w-0 items-center gap-2 pr-4">
              <FieldIcon icon={Split} />
              <span className="truncate">{triggerLabel}</span>
            </span>
            <ChevronsUpDown className="h-4 w-4 shrink-0 opacity-50" />
          </Button>
        </PopoverTrigger>
        <PopoverContent className="p-0" style={WIDE} align="start">
          <Command>
            <CommandInput placeholder="Search fee leg..." />
            <CommandList>
              <CommandEmpty>No unpaid fee legs.</CommandEmpty>
              <CommandGroup>
                {legs.map((leg) => {
                  const key = feeLegKey(leg.feeLeg, leg.deliveryId);
                  const delivery = deliveryOf(leg.deliveryId);
                  const stats = delivery ? getDeliveryVolumeAndFee(delivery) : null;
                  const volumeFee = stats ? formatVolumeAndFee(stats.liters, stats.amount) : "";
                  const isFullTrip = leg.feeLeg === "FULL_TRIP";
                  const remaining = `₦${leg.remaining.toLocaleString()} remaining`;
                  return (
                    <CommandItem
                      key={key}
                      value={`${leg.label} ${key} ${isFullTrip ? "full trip" : ""} ${volumeFee}`}
                      onSelect={() => {
                        onSelect(leg.feeLeg, leg.deliveryId || "");
                        setOpen(false);
                      }}
                    >
                      <Check className={cn("mr-2 h-4 w-4 shrink-0", selectionKey === key ? "opacity-100" : "opacity-0")} />
                      <div className="flex flex-col text-left">
                        <span className="font-semibold text-sm">{isFullTrip ? "Full Trip" : leg.label}</span>
                        <span className="text-xs text-muted-foreground mt-0.5">
                          {isFullTrip
                            ? `Pays origin, depot, and all destinations together • ${remaining}`
                            : volumeFee
                              ? `${volumeFee} • ${remaining}`
                              : remaining}
                        </span>
                      </div>
                    </CommandItem>
                  );
                })}
              </CommandGroup>
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
    </div>
  );
}
