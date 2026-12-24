"use client";

import { useId, useState } from "react";
import { Check, ChevronsUpDown, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

export type SearchSelectOption = {
  value: string;
  label: string;
  /** Second line, e.g. a code or a location. Also searched. */
  hint?: string | null;
  disabled?: boolean;
  /** Group heading; options keep their order inside a group. */
  group?: string;
};

/**
 * UX-002: the one searchable select (cmdk in a popover), for long lists such
 * as stations, clients, trucks or suppliers. Replaces the @base-ui/react
 * combobox for new screens. Keyboard: Enter or Space opens, type to filter,
 * arrows move, Enter picks, Escape closes. The trigger is a real button with
 * the picked label, so screen readers announce the value; the field label
 * comes from `aria-label` or a `<label htmlFor={id}>`.
 */
export function SearchSelect({
  id,
  options,
  value,
  onChange,
  placeholder = "Select…",
  searchPlaceholder = "Search…",
  emptyText = "Nothing matches.",
  clearable = false,
  disabled = false,
  className,
  "aria-label": ariaLabel,
  "aria-invalid": ariaInvalid,
}: {
  id?: string;
  options: readonly SearchSelectOption[];
  value: string | null;
  onChange: (value: string | null) => void;
  placeholder?: string;
  searchPlaceholder?: string;
  emptyText?: string;
  clearable?: boolean;
  disabled?: boolean;
  className?: string;
  "aria-label"?: string;
  "aria-invalid"?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const autoId = useId();
  const listId = `${id ?? autoId}-list`;
  const picked = value === null ? null : options.find((o) => o.value === value) ?? null;

  const groups = new Map<string, SearchSelectOption[]>();
  for (const o of options) {
    const key = o.group ?? "";
    groups.set(key, [...(groups.get(key) ?? []), o]);
  }

  return (
    <div className={cn("flex items-center gap-1", className)}>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            id={id}
            type="button"
            variant="outline"
            role="combobox"
            aria-expanded={open}
            aria-controls={listId}
            aria-label={ariaLabel}
            aria-invalid={ariaInvalid}
            disabled={disabled}
            className="min-h-11 w-full justify-between font-normal"
          >
            <span className={cn("truncate", !picked && "text-muted-foreground")}>{picked ? picked.label : placeholder}</span>
            <ChevronsUpDown aria-hidden="true" className="size-4 shrink-0 opacity-60" />
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-(--radix-popover-trigger-width) min-w-64 p-0" align="start">
          <Command
            filter={(itemValue, search) => {
              const o = options.find((x) => x.value === itemValue);
              const hay = `${o?.label ?? ""} ${o?.hint ?? ""}`.toLowerCase();
              return search.trim().toLowerCase().split(/\s+/).every((w) => hay.includes(w)) ? 1 : 0;
            }}
          >
            <CommandInput placeholder={searchPlaceholder} />
            <CommandList id={listId}>
              <CommandEmpty>{emptyText}</CommandEmpty>
              {[...groups].map(([heading, items]) => (
                <CommandGroup key={heading || "_"} heading={heading || undefined}>
                  {items.map((o) => (
                    <CommandItem
                      key={o.value}
                      value={o.value}
                      disabled={o.disabled}
                      onSelect={() => {
                        onChange(o.value);
                        setOpen(false);
                      }}
                      className="min-h-11"
                    >
                      <Check aria-hidden="true" className={cn("size-4", o.value === value ? "opacity-100" : "opacity-0")} />
                      <span className="flex min-w-0 flex-col">
                        <span className="truncate">{o.label}</span>
                        {o.hint && <span className="truncate text-xs text-muted-foreground">{o.hint}</span>}
                      </span>
                    </CommandItem>
                  ))}
                </CommandGroup>
              ))}
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
      {clearable && picked && !disabled && (
        <Button type="button" variant="ghost" size="icon" aria-label="Clear selection" onClick={() => onChange(null)} className="size-11 shrink-0">
          <X aria-hidden="true" className="size-4" />
        </Button>
      )}
    </div>
  );
}
