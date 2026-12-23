"use client";

import { useState } from "react";
import { AlignLeft, Banknote, ChevronsUpDown, Hash, Landmark } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { FormattedNumberInput } from "@/components/ui/formatted-number-input";
import { Select, SelectContent, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { FieldIcon, IconSelectItems, OUTGOING_PAYMENT_METHOD_OPTIONS } from "@/components/fleet/payments/payment-method-options";
import type { MetaBankAccount, OutgoingFormData, SetFormData } from "./outgoing-payment-helpers";

const PURPOSES = [
  "Fuel Purchase",
  "Vehicle Maintenance & Repair",
  "Driver Allowance",
  "Toll Gate Fee",
  "Local Government Ticket",
  "Tyre Repair / Replacement",
  "Police / Security Checkpoint",
  "Union Dues / NUPENG",
  "Office Supplies",
  "Transport Fee Payout",
];

/** Amount, method, paying account, reference and purpose: the same for every category. */
export function PaymentMethodFields({
  formData,
  setFormData,
  bankAccounts,
  descriptionRequired,
}: {
  formData: OutgoingFormData;
  setFormData: SetFormData;
  bankAccounts: MetaBankAccount[];
  descriptionRequired: boolean;
}) {
  const [bankOpen, setBankOpen] = useState(false);
  const account = bankAccounts.find((a) => a.id === formData.bankAccountId);

  return (
    <>
      <div className="space-y-2">
        <Label>Amount Paid (₦) *</Label>
        <FormattedNumberInput
          required
          value={formData.amount}
          onChange={(e) => setFormData({ ...formData, amount: e.target.value })}
          placeholder="e.g. 50000"
          prefixIcon={<FieldIcon icon={Banknote} />}
          prefixText="₦"
        />
      </div>

      <div className="space-y-2">
        <Label>Payment Method *</Label>
        <Select value={formData.paymentMethod} onValueChange={(val) => setFormData({ ...formData, paymentMethod: val })} required>
          <SelectTrigger className="w-full">
            <SelectValue placeholder="Select Payment Method" />
          </SelectTrigger>
          <SelectContent position="popper">
            <IconSelectItems options={OUTGOING_PAYMENT_METHOD_OPTIONS} />
          </SelectContent>
        </Select>
      </div>

      {formData.paymentMethod !== "CASH" && (
        <div className="space-y-2">
          <Label>Paying Bank Account *</Label>
          <Popover open={bankOpen} onOpenChange={setBankOpen}>
            <PopoverTrigger asChild className="w-full">
              <Button variant="outline" role="combobox" aria-expanded={bankOpen} className="h-9 w-full justify-between font-normal">
                <span className="flex min-w-0 flex-1 items-center gap-2 text-left">
                  <FieldIcon icon={Landmark} />
                  <span className="truncate">
                    {account ? `${account.accountName ? account.accountName + " - " : ""}${account.bankName}` : "Select Bank Account..."}
                  </span>
                </span>
                <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
              </Button>
            </PopoverTrigger>
            <PopoverContent className="p-0" style={{ width: "var(--radix-popover-trigger-width)" }} align="start">
              <Command>
                <CommandInput placeholder="Search bank account..." />
                <CommandList>
                  <CommandEmpty>No bank accounts found.</CommandEmpty>
                  <CommandGroup>
                    {bankAccounts.map((a) => (
                      <CommandItem
                        key={a.id}
                        value={`${a.bankName} ${a.accountName || ""} ${a.accountNumber}`}
                        onSelect={() => {
                          setFormData({ ...formData, bankAccountId: a.id });
                          setBankOpen(false);
                        }}
                        data-checked={formData.bankAccountId === a.id}
                      >
                        <div className="flex flex-col text-left">
                          <span className="font-semibold text-sm">{a.bankName}</span>
                          <span className="text-xs text-muted-foreground mt-0.5">
                            {a.accountName ? a.accountName + " • " : ""}
                            {a.accountNumber}
                          </span>
                        </div>
                      </CommandItem>
                    ))}
                  </CommandGroup>
                </CommandList>
              </Command>
            </PopoverContent>
          </Popover>
        </div>
      )}

      <div className="space-y-2">
        <Label>Transaction Reference</Label>
        <InputGroup>
          <InputGroupAddon>
            <FieldIcon icon={Hash} />
          </InputGroupAddon>
          <InputGroupInput
            type="text"
            value={formData.reference}
            onChange={(e) => setFormData({ ...formData, reference: e.target.value })}
            placeholder="e.g. TXN-12345 (Optional)"
          />
        </InputGroup>
      </div>

      <div className="space-y-2 md:col-span-2">
        <Label>Description / Purpose {descriptionRequired ? "*" : ""}</Label>
        <InputGroup>
          <InputGroupAddon>
            <FieldIcon icon={AlignLeft} />
          </InputGroupAddon>
          <InputGroupInput
            list="expense-descriptions"
            required={descriptionRequired}
            value={formData.description}
            onChange={(e) => setFormData({ ...formData, description: e.target.value })}
            placeholder="Select or type a purpose..."
          />
        </InputGroup>
        <datalist id="expense-descriptions">
          {PURPOSES.map((p) => (
            <option key={p} value={p} />
          ))}
        </datalist>
      </div>
    </>
  );
}
