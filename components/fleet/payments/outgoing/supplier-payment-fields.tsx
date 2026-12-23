"use client";

import { useState } from "react";
import { Check, ChevronsUpDown } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { IconSelectItems, PAYMENT_TYPE_OPTIONS } from "@/components/fleet/payments/payment-method-options";
import {
  isSupplierFullPaymentType,
  naira,
  supplierOrderBalanceAmount,
  type MetaOrder,
  type MetaSupplier,
  type OutgoingFormData,
  type SetFormData,
} from "./outgoing-payment-helpers";

/** Supplier, the order being paid (or an advance), and the payment type. */
export function SupplierPaymentFields({
  formData,
  setFormData,
  suppliers,
  supplierOrders,
  selectedSupplier,
  selectedSupplierOrder,
}: {
  formData: OutgoingFormData;
  setFormData: SetFormData;
  suppliers: MetaSupplier[];
  supplierOrders: MetaOrder[];
  selectedSupplier: MetaSupplier | null | undefined;
  selectedSupplierOrder: MetaOrder | null | undefined;
}) {
  const [supplierOpen, setSupplierOpen] = useState(false);
  const [orderOpen, setOrderOpen] = useState(false);

  return (
    <>
      <div className="space-y-2 md:col-span-2">
        <Label>Supplier *</Label>
        <Popover open={supplierOpen} onOpenChange={setSupplierOpen}>
          <PopoverTrigger asChild>
            <Button variant="outline" className="w-full justify-between font-normal">
              {selectedSupplier?.name || "Select supplier..."}
              <ChevronsUpDown className="h-4 w-4 opacity-50" />
            </Button>
          </PopoverTrigger>
          <PopoverContent className="p-0 w-[var(--radix-popover-trigger-width)]" align="start">
            <Command>
              <CommandInput placeholder="Search supplier..." />
              <CommandList>
                <CommandEmpty>No supplier found.</CommandEmpty>
                <CommandGroup>
                  {suppliers.map((s) => (
                    <CommandItem
                      key={s.id}
                      value={s.name}
                      onSelect={() => {
                        setFormData({ ...formData, supplierId: s.id, supplierOrderId: "none" });
                        setSupplierOpen(false);
                      }}
                    >
                      <Check className={cn("mr-2 h-4 w-4", formData.supplierId === s.id ? "opacity-100" : "opacity-0")} />
                      {s.name}
                    </CommandItem>
                  ))}
                </CommandGroup>
              </CommandList>
            </Command>
          </PopoverContent>
        </Popover>
      </div>
      <div className="space-y-2 md:col-span-2">
        <Label>Procurement order (optional)</Label>
        <Popover open={orderOpen} onOpenChange={setOrderOpen}>
          <PopoverTrigger asChild>
            <Button variant="outline" className="w-full justify-between font-normal" disabled={!formData.supplierId}>
              {selectedSupplierOrder
                ? `${selectedSupplierOrder.reference || selectedSupplierOrder.id.slice(0, 8)} • ${naira(selectedSupplierOrder.balance)} due`
                : "Advance / no order"}
              <ChevronsUpDown className="h-4 w-4 opacity-50" />
            </Button>
          </PopoverTrigger>
          <PopoverContent className="p-0 w-[var(--radix-popover-trigger-width)]" align="start">
            <Command>
              <CommandInput placeholder="Search order..." />
              <CommandList>
                <CommandEmpty>No orders with balance due.</CommandEmpty>
                <CommandGroup>
                  <CommandItem
                    value="none"
                    onSelect={() => {
                      setFormData({ ...formData, supplierOrderId: "none", amount: "" });
                      setOrderOpen(false);
                    }}
                  >
                    Advance / no order
                  </CommandItem>
                  {supplierOrders.map((o) => (
                    <CommandItem
                      key={o.id}
                      value={`${o.reference || o.id} ${o.supplier || ""}`}
                      onSelect={() => {
                        setFormData({
                          ...formData,
                          supplierOrderId: o.id,
                          amount: isSupplierFullPaymentType(formData.paymentType) ? supplierOrderBalanceAmount(o) : "",
                        });
                        setOrderOpen(false);
                      }}
                    >
                      {o.reference || o.id.slice(0, 8)} — {naira(o.balance)} due
                    </CommandItem>
                  ))}
                </CommandGroup>
              </CommandList>
            </Command>
          </PopoverContent>
        </Popover>
      </div>
      <div className="space-y-2">
        <Label>Payment type</Label>
        <Select
          value={formData.paymentType}
          onValueChange={(v) => {
            setFormData({
              ...formData,
              paymentType: v,
              amount: isSupplierFullPaymentType(v) && selectedSupplierOrder ? supplierOrderBalanceAmount(selectedSupplierOrder) : "",
            });
          }}
        >
          <SelectTrigger className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent position="popper">
            <IconSelectItems options={PAYMENT_TYPE_OPTIONS} />
          </SelectContent>
        </Select>
      </div>
    </>
  );
}
