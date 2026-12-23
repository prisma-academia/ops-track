"use client";

import { useState } from "react";
import { Building as BuildingIcon, Check, ChevronsUpDown, Container as TankerTruckIcon, Waypoints as Route03Icon } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Command, CommandGroup, CommandItem, CommandList } from "@/components/ui/command";
import { AppIcon } from "@/components/ui/app-icon";
import { CATEGORY_TITLES, type ExpenseCategory } from "./outgoing-payment-helpers";

const CATEGORY_ICONS: Record<ExpenseCategory, typeof BuildingIcon> = {
  PERSONAL_EXPENSE: BuildingIcon,
  FLEET_EXPENSE: TankerTruckIcon,
  SUPPLIER_PAYMENT: BuildingIcon,
  TRANSPORT_FEE: Route03Icon,
};

const CATEGORY_ORDER: ExpenseCategory[] = ["PERSONAL_EXPENSE", "FLEET_EXPENSE", "SUPPLIER_PAYMENT", "TRANSPORT_FEE"];

/** "Expense Category *": what kind of money is going out. Picking one shows the matching form. */
export function CategoryPicker({
  category,
  onSelect,
  onClear,
}: {
  category: ExpenseCategory | "";
  onSelect: (value: ExpenseCategory) => void;
  onClear: () => void;
}) {
  const [open, setOpen] = useState(false);
  const meta = category ? CATEGORY_TITLES[category] : null;

  return (
    <div className="space-y-2">
      <Label>Expense Category *</Label>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild className="w-full">
          <Button variant="outline" role="combobox" aria-expanded={open} className="w-full justify-between font-normal text-left h-auto py-2.5">
            <div className="flex items-center gap-2.5 truncate pr-4">
              {category && meta ? (
                <>
                  <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
                    <AppIcon icon={CATEGORY_ICONS[category]} size={16} strokeWidth={2} />
                  </div>
                  <div className="flex flex-col text-left">
                    <span className="text-sm font-medium">{meta.title}</span>
                    <span className="text-xs text-muted-foreground truncate">{meta.description}</span>
                  </div>
                </>
              ) : (
                <span className="text-muted-foreground text-sm">Select expense category...</span>
              )}
            </div>
            <ChevronsUpDown className="h-4 w-4 shrink-0 opacity-50" />
          </Button>
        </PopoverTrigger>
        <PopoverContent className="p-0" style={{ width: "var(--radix-popover-trigger-width)" }} align="start">
          <Command>
            <CommandList>
              <CommandGroup>
                {CATEGORY_ORDER.map((value) => {
                  const opt = CATEGORY_TITLES[value];
                  const isSelected = category === value;
                  return (
                    <CommandItem
                      key={value}
                      value={`${opt.title} ${opt.description}`}
                      onSelect={() => {
                        onSelect(value);
                        setOpen(false);
                      }}
                      className="flex items-center gap-3 p-3 cursor-pointer"
                    >
                      <div
                        className={cn(
                          "flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border transition-colors",
                          isSelected ? "border-primary/40 bg-primary/15 text-primary" : "border-border/60 bg-muted/40 text-muted-foreground"
                        )}
                      >
                        <AppIcon icon={CATEGORY_ICONS[value]} size={18} strokeWidth={2} />
                      </div>
                      <div className="flex flex-col text-left flex-1 min-w-0">
                        <span className={cn("font-medium text-sm", isSelected && "font-semibold text-primary")}>{opt.title}</span>
                        <span className="text-xs text-muted-foreground mt-0.5 line-clamp-1">{opt.description}</span>
                      </div>
                      <Check className={cn("ml-auto h-4 w-4 shrink-0 transition-opacity", isSelected ? "opacity-100 text-primary" : "opacity-0")} />
                    </CommandItem>
                  );
                })}
              </CommandGroup>
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
      {category && (
        <Button type="button" variant="link" className="h-auto p-0 text-xs text-muted-foreground" onClick={onClear}>
          Change category
        </Button>
      )}
    </div>
  );
}
