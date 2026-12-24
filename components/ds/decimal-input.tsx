"use client";

import { useState, type ComponentProps } from "react";
import { cn } from "@/lib/utils";

/**
 * UX-002: money and litres inputs. The value is a plain decimal string
 * ("1234.50"), never a JS number, so it goes to the API unchanged
 * (DM-001). Shown with thousands separators when not being edited; 16 px on
 * mobile so iOS doesn't zoom; tabular figures.
 */
export function normaliseDecimal(raw: string, decimals: number): string | null {
  const cleaned = raw.replace(/[,\s₦]/g, "").replace(/l$/i, "");
  if (cleaned === "") return "";
  if (!new RegExp(`^\\d+(\\.\\d{0,${decimals}})?$`).test(cleaned)) return null;
  const [whole, frac = ""] = cleaned.split(".");
  const w = whole.replace(/^0+(?=\d)/, "");
  return decimals ? `${w}.${frac.padEnd(decimals, "0")}` : w;
}

export function groupDecimal(value: string): string {
  if (!value) return "";
  const [whole, frac] = value.split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return frac !== undefined ? `${grouped}.${frac}` : grouped;
}

type Props = Omit<ComponentProps<"input">, "value" | "onChange" | "type"> & {
  value: string;
  onValueChange: (value: string) => void;
  decimals: number;
  prefix?: string;
  suffix?: string;
};

function DecimalInput({ value, onValueChange, decimals, prefix, suffix, className, onBlur, onFocus, ...rest }: Props) {
  const [editing, setEditing] = useState<string | null>(null);
  const invalid = editing !== null && normaliseDecimal(editing, decimals) === null;
  return (
    <div className={cn("flex h-9 w-full items-center rounded-md border border-input bg-transparent shadow-xs focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50 dark:bg-input/30", invalid && "border-destructive", className)}>
      {prefix ? <span aria-hidden="true" className="pl-2.5 text-sm text-muted-foreground">{prefix}</span> : null}
      <input
        {...rest}
        type="text"
        inputMode="decimal"
        autoComplete="off"
        aria-invalid={invalid || rest["aria-invalid"]}
        className="h-full w-full min-w-0 bg-transparent px-2.5 text-right text-base tabular-nums outline-none md:text-sm"
        value={editing ?? groupDecimal(value)}
        onFocus={(e) => { setEditing(value); onFocus?.(e); }}
        onChange={(e) => {
          setEditing(e.target.value);
          const n = normaliseDecimal(e.target.value, decimals);
          if (n !== null) onValueChange(n);
        }}
        onBlur={(e) => { setEditing(null); onBlur?.(e); }}
      />
      {suffix ? <span aria-hidden="true" className="pr-2.5 text-sm text-muted-foreground">{suffix}</span> : null}
    </div>
  );
}

/** Naira, kobo precision. */
export function MoneyInput(props: Omit<Props, "decimals" | "prefix" | "suffix">) {
  return <DecimalInput {...props} decimals={2} prefix="₦" />;
}

/** Litres, to the millilitre. */
export function LitresInput(props: Omit<Props, "decimals" | "prefix" | "suffix"> & { decimals?: number }) {
  return <DecimalInput {...props} decimals={props.decimals ?? 3} suffix="L" />;
}
