"use client";

import { NIGERIAN_BANKS } from "@/lib/bank-accounts/nigerian-banks";
import { useState, useEffect } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import * as z from "zod";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";
import { apiPost, apiPatch } from "@/lib/client/api";
import { CheckIcon, ChevronsUpDown } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { cn } from "@/lib/utils";

const formSchema = z.object({
  scope: z.enum(["STATION", "FLEET"]),
  accountName: z.string().min(2, "Account Name is required"),
  accountNumber: z.string().min(2, "Account Number is required"),
  bankName: z.string().min(2, "Bank Name is required"),
  isActive: z.boolean(),
  /** Q10: listed on the client portal's Payments page (station accounts). */
  showToClients: z.boolean(),
});

type FormValues = z.infer<typeof formSchema>;

interface BankAccountFormModalProps {
  tenantSlug?: string;
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
  initialData?: (Partial<FormValues> & { id?: string; bankSlug?: string | null; bankCode?: string | null }) | null;
  fixedScope?: "STATION" | "FLEET";
  hasTransactions?: boolean;
}

export function BankAccountFormModal({
  isOpen,
  onClose,
  onSuccess,
  initialData,
  fixedScope,
  hasTransactions = false,
}: BankAccountFormModalProps) {
  const [isSubmitting, setIsSubmitting] = useState(false);
  const banks = NIGERIAN_BANKS;
  const [openBankSelect, setOpenBankSelect] = useState(false);
  const [selectedBankCode, setSelectedBankCode] = useState<string>("");
  const [selectedBankSlug, setSelectedBankSlug] = useState<string>("");


  const { register, handleSubmit, setValue, watch, reset, formState: { errors } } = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: {
      scope: initialData?.scope || fixedScope || "STATION",
      accountName: initialData?.accountName || "",
      accountNumber: initialData?.accountNumber || "",
      bankName: initialData?.bankName || "",
      isActive: initialData?.isActive ?? true,
      showToClients: initialData?.showToClients ?? false,
    },
  });

  const bankName = watch("bankName");
  const isActive = watch("isActive");
  const showToClients = watch("showToClients");
  const scope = watch("scope");

  useEffect(() => {
    if (isOpen) {
      reset({
        scope: initialData?.scope || fixedScope || "STATION",
        accountName: initialData?.accountName || "",
        accountNumber: initialData?.accountNumber || "",
        bankName: initialData?.bankName || "",
        isActive: initialData?.isActive ?? true,
        showToClients: initialData?.showToClients ?? false,
      });
      setSelectedBankCode(initialData?.bankCode || "");
      setSelectedBankSlug(initialData?.bankSlug || "");
    }
  }, [isOpen, initialData, fixedScope, reset]);

  // D-06: fixed bank list; match the saved bank when editing.
  useEffect(() => {
    if (isOpen && initialData?.bankName && !selectedBankCode) {
      const b = banks.find((x) => x.name.toLowerCase() === initialData.bankName?.toLowerCase());
      if (b) {
        setSelectedBankCode(b.code);
        setSelectedBankSlug(b.slug);
      }
    }
  }, [isOpen, initialData, banks, selectedBankCode]);

  const onSubmit = async (data: FormValues) => {
    setIsSubmitting(true);
    try {
      const payload = {
        ...data,
        bankSlug: selectedBankSlug || null,
        bankCode: selectedBankCode || null,
        showToClients: data.scope === "STATION" ? data.showToClients : false,
        ...(initialData && hasTransactions ? { accountNumber: initialData.accountNumber } : {}),
      };
      if (initialData) {
        const res = await apiPatch(`/api/tenant/bank-accounts/${initialData.id}`, payload);
        if (res.error) throw new Error(res.error.message);
      } else {
        const res = await apiPost(`/api/tenant/bank-accounts`, payload);
        if (res.error) throw new Error(res.error.message);
      }

      toast.success(initialData ? "Bank account updated" : "Bank account created");
      onSuccess();
      onClose();
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : "An error occurred");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Dialog open={isOpen} onOpenChange={(open) => {
      if (!open) {
        reset();
        onClose();
      }
    }}>
      <DialogContent className="sm:max-w-[480px]">
        <DialogHeader>
          <DialogTitle>{initialData ? "Edit Bank Account" : "Add Bank Account"}</DialogTitle>
        </DialogHeader>

        <form onSubmit={handleSubmit(onSubmit)} className="space-y-4 pt-1">
          {/* Scope (Only if not fixed by context) */}
          {!fixedScope && !initialData && (
            <div className="space-y-2">
              <Label>Scope</Label>
              <Select 
                value={watch("scope")} 
                onValueChange={(value: "STATION" | "FLEET") => setValue("scope", value, { shouldValidate: true })}
              >
                <SelectTrigger className="w-full">
                  <SelectValue placeholder="Select Scope" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="STATION">Station</SelectItem>
                  <SelectItem value="FLEET">Fleet</SelectItem>
                </SelectContent>
              </Select>
              {errors.scope && <p className="text-sm text-red-500">{errors.scope.message}</p>}
            </div>
          )}

          {/* 1. Bank Name Selection */}
          <div className="space-y-2">
            <Label>Bank Name</Label>
            <Popover open={openBankSelect} onOpenChange={setOpenBankSelect}>
              <PopoverTrigger asChild>
                <Button
                  variant="outline"
                  role="combobox"
                  aria-expanded={openBankSelect}
                  className="w-full justify-between h-10 font-normal"
                  disabled={hasTransactions}
                >
                  {bankName ? (
                    <span className="font-medium text-foreground">{bankName}</span>
                  ) : (
                    <span className="text-muted-foreground">Select bank...</span>
                  )}
                  <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-[var(--radix-popover-trigger-width)] p-0" align="start">
                <Command>
                  <CommandInput placeholder="Search bank..." />
                  <CommandList>
                    <CommandEmpty>No bank found.</CommandEmpty>
                    <CommandGroup className="max-h-64 overflow-y-auto">
                      {banks.map((bank, index) => (
                        <CommandItem
                          key={`${bank.code}-${bank.name}-${index}`}
                          value={bank.name}
                          onSelect={() => {
                            setValue("bankName", bank.name, { shouldValidate: true });
                            setSelectedBankCode(bank.code);
                            setSelectedBankSlug(bank.slug);
                            setOpenBankSelect(false);
                          }}
                        >
                          <CheckIcon
                            className={cn(
                              "mr-2 h-4 w-4",
                              selectedBankCode === bank.code ? "opacity-100" : "opacity-0"
                            )}
                          />
                          {bank.name}
                        </CommandItem>
                      ))}
                    </CommandGroup>
                  </CommandList>
                </Command>
              </PopoverContent>
            </Popover>
            {errors.bankName && <p className="text-sm text-red-500">{errors.bankName.message}</p>}
          </div>

          {/* 2. Account Number Input */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label>Account Number</Label>
              {hasTransactions && (
                <span className="text-xs text-amber-600 dark:text-amber-500 font-medium">
                  Locked (has transactions)
                </span>
              )}
            </div>
            <div className="relative">
              <Input
                {...register("accountNumber")}
                maxLength={10}
                placeholder="e.g. 0123456789"
                disabled={hasTransactions}
                onChange={(e) => {
                  const cleaned = e.target.value.replace(/\D/g, "").slice(0, 10);
                  setValue("accountNumber", cleaned, { shouldValidate: true });
                }}
                className={cn(
                  "font-mono tracking-wider",
                  hasTransactions && "bg-muted cursor-not-allowed opacity-80"
                )}
              />
            </div>
            {hasTransactions ? (
              <p className="text-xs text-muted-foreground">
                Account number cannot be changed because this account has transaction records.
              </p>
            ) : errors.accountNumber ? (
              <p className="text-sm text-red-500">{errors.accountNumber.message}</p>
            ) : null}
          </div>

          {/* 3. Account Name: typed as it appears on the bank statement (D-06: no online lookup). */}
          <div className="space-y-1.5">
            <Label htmlFor="bank-account-name">Account Name</Label>
            <Input id="bank-account-name" {...register("accountName")} placeholder="As it appears on the bank statement" />
            <p className="text-xs text-muted-foreground">Check it against a statement or a test transfer; the name is not looked up online.</p>
            {errors.accountName && (
              <p className="text-sm text-red-500">{errors.accountName.message}</p>
            )}
          </div>

          {/* 4. Boxed Active Status with Switch */}
          <div className="flex items-center justify-between rounded-xl border bg-muted/20 p-3.5">
            <div className="space-y-0.5">
              <div className="flex items-center gap-2">
                <Label htmlFor="isActive" className="text-sm font-medium cursor-pointer">
                  Account Status
                </Label>
                <Badge
                  variant="secondary"
                  className={cn(
                    "text-xs font-semibold px-2 py-0.5",
                    isActive
                      ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800"
                      : "bg-muted text-muted-foreground border border-border"
                  )}
                >
                  {isActive ? "Active" : "Inactive"}
                </Badge>
              </div>
              <p className="text-xs text-muted-foreground">
                {isActive
                  ? "This account is active and available for payment selections."
                  : "This account is inactive and hidden from active payment choices."}
              </p>
            </div>
            <Switch
              id="isActive"
              checked={isActive}
              onCheckedChange={(checked) => setValue("isActive", checked, { shouldValidate: true })}
            />
          </div>

          {/* 5. Q10: show to clients for payments (station accounts only) */}
          {scope === "STATION" && (
            <div className="flex items-center justify-between rounded-xl border bg-muted/20 p-3.5">
              <div className="space-y-0.5">
                <Label htmlFor="showToClients" className="text-sm font-medium cursor-pointer">
                  Show to clients
                </Label>
                <p className="text-xs text-muted-foreground">
                  {showToClients
                    ? "Clients of the stations this account is assigned to see it on their Payments page."
                    : "Clients don't see this account. Turn on to list it as a transfer account on their Payments page."}
                </p>
              </div>
              <Switch
                id="showToClients"
                checked={showToClients}
                onCheckedChange={(checked) => setValue("showToClients", checked, { shouldValidate: true })}
              />
            </div>
          )}

          <DialogFooter className="pt-2">
            <Button type="button" variant="outline" onClick={onClose} disabled={isSubmitting}>
              Cancel
            </Button>
            <Button type="submit" disabled={isSubmitting}>
              {isSubmitting ? "Saving..." : "Save"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

