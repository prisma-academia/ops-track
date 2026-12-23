"use client";

import { useState, type CSSProperties } from "react";
import { Check, ChevronsUpDown, ClipboardList, Truck, UserRound, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { FieldIcon } from "@/components/fleet/payments/payment-method-options";
import type { MetaOrder, MetaTransporter, MetaTruck, OutgoingFormData, SetFormData } from "./outgoing-payment-helpers";

type Option = { id: string; label: string; searchValue: string };

/** A searchable single choice; picking the chosen item again clears it. */
function PickerField({
  label,
  icon,
  placeholder,
  searchPlaceholder,
  emptyText,
  options,
  value,
  selectedLabel,
  onChange,
  contentClassName,
  contentStyle,
}: {
  label: string;
  icon: LucideIcon;
  placeholder: string;
  searchPlaceholder: string;
  emptyText: string;
  options: Option[];
  value: string;
  selectedLabel: string | undefined;
  onChange: (id: string) => void;
  contentClassName: string;
  contentStyle?: CSSProperties;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="space-y-2 flex flex-col justify-end">
      <Label>{label}</Label>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild className="w-full">
          <Button variant="outline" role="combobox" aria-expanded={open} className="w-full justify-between font-normal">
            <span className="flex min-w-0 items-center gap-2">
              <FieldIcon icon={icon} />
              <span className="truncate">{value ? selectedLabel : placeholder}</span>
            </span>
            <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
          </Button>
        </PopoverTrigger>
        <PopoverContent className={contentClassName} style={contentStyle} align="start">
          <Command>
            <CommandInput placeholder={searchPlaceholder} />
            <CommandList>
              <CommandEmpty>{emptyText}</CommandEmpty>
              <CommandGroup>
                {options.map((o) => (
                  <CommandItem
                    key={o.id}
                    value={o.searchValue}
                    onSelect={() => {
                      onChange(value === o.id ? "" : o.id);
                      setOpen(false);
                    }}
                  >
                    <Check className={cn("mr-2 h-4 w-4", value === o.id ? "opacity-100" : "opacity-0")} />
                    {o.label}
                  </CommandItem>
                ))}
              </CommandGroup>
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
    </div>
  );
}

/** Transporter, truck and order for a fleet expense or transport fee. Fields a chosen trip already fills are hidden. */
export function TripPartyFields({
  isTransportFee,
  formData,
  setFormData,
  transporters,
  trucks,
  orders,
  showTransporter,
  showTruck,
  showOrder,
}: {
  isTransportFee: boolean;
  formData: OutgoingFormData;
  setFormData: SetFormData;
  transporters: MetaTransporter[];
  trucks: MetaTruck[];
  orders: MetaOrder[];
  showTransporter: boolean;
  showTruck: boolean;
  showOrder: boolean;
}) {
  const truck = trucks.find((t) => t.id === formData.truckId);
  const order = orders.find((o) => o.id === formData.orderId);
  return (
    <>
      {showTransporter && (
        <PickerField
          label={`Transporter ${isTransportFee ? "*" : ""}`}
          icon={UserRound}
          placeholder="Select Transporter..."
          searchPlaceholder="Search transporter..."
          emptyText="No transporters found."
          options={transporters.map((t) => ({ id: t.id, label: t.name, searchValue: t.name }))}
          value={formData.transporterId}
          selectedLabel={transporters.find((t) => t.id === formData.transporterId)?.name}
          onChange={(id) => setFormData({ ...formData, transporterId: id })}
          contentClassName="p-0"
          contentStyle={{ width: "var(--radix-popover-trigger-width)" }}
        />
      )}
      {showTruck && (
        <PickerField
          label="Truck (Optional)"
          icon={Truck}
          placeholder="Select Truck..."
          searchPlaceholder="Search truck..."
          emptyText="No trucks found."
          options={trucks.map((t) => ({ id: t.id, label: `${t.name} - ${t.truckNumber}`, searchValue: `${t.name} ${t.truckNumber}` }))}
          value={formData.truckId}
          selectedLabel={truck ? `${truck.name} - ${truck.truckNumber || truck.plateNumber}` : "Select Truck..."}
          onChange={(id) => setFormData({ ...formData, truckId: id })}
          contentClassName="w-[--radix-popover-trigger-width] p-0"
        />
      )}
      {showOrder && (
        <PickerField
          label="Order (Optional)"
          icon={ClipboardList}
          placeholder="Select Order..."
          searchPlaceholder="Search order..."
          emptyText="No orders found."
          options={orders.map((o) => ({ id: o.id, label: o.reference || o.id.substring(0, 8), searchValue: o.reference || o.id }))}
          value={formData.orderId}
          selectedLabel={order ? order.reference || order.id.substring(0, 8) : "Select Order..."}
          onChange={(id) => setFormData({ ...formData, orderId: id })}
          contentClassName="w-[--radix-popover-trigger-width] p-0"
        />
      )}
    </>
  );
}
