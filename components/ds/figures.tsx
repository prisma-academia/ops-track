import type { DecimalInput } from "@/lib/shared/money";
import { DEFAULT_TIME_ZONE, formatDate, formatLitres, formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";

/**
 * UX-002: figures on screen, one way (11 §5.2 "Money display"). They replace
 * hand-written "₦" and "Liters/Litres/L" variants. Tabular numerals so columns
 * line up; negative money in the danger colour with a real minus; a missing
 * value reads as "not recorded" to screen readers instead of a bare dash.
 */
const MISSING = (
  <span aria-label="Not recorded" className="text-muted-foreground">
    —
  </span>
);

export function Money({
  value,
  currency,
  compact,
  decimals,
  signed,
  className,
}: {
  value: DecimalInput | null | undefined;
  currency?: string;
  /** "₦1.2M": the full figure is in the title. */
  compact?: boolean;
  decimals?: number;
  /** Colour negatives as danger (for variances, profit and loss). */
  signed?: boolean;
  className?: string;
}) {
  const text = formatMoney(value, { currency, compact, decimals });
  if (text === "—") return MISSING;
  const negative = text.startsWith("-");
  return (
    <span
      className={cn("tabular-nums whitespace-nowrap", signed && negative && "text-destructive-soft-foreground", className)}
      title={compact ? formatMoney(value, { currency, decimals }) : undefined}
    >
      {negative ? `−${text.slice(1)}` : text}
    </span>
  );
}

export function Litres({ value, decimals = 2, className }: { value: DecimalInput | null | undefined; decimals?: number; className?: string }) {
  const text = formatLitres(value, decimals);
  if (text === "—") return MISSING;
  return <span className={cn("tabular-nums whitespace-nowrap", className)}>{text}</span>;
}

/**
 * A business date. Pass the server's `YYYY-MM-DD` string (11 §5.3: business
 * days come from the server, never from the browser clock) or an instant,
 * shown in the tenant's time zone. Renders a `<time>` for machines.
 */
export function BusinessDate({ value, timeZone = DEFAULT_TIME_ZONE, className }: { value: string | Date | null | undefined; timeZone?: string; className?: string }) {
  if (!value) return MISSING;
  const dayOnly = typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);
  // formatDate shows a bare business day as that day, whatever the zone.
  const text = formatDate(value, timeZone);
  const at = dayOnly ? null : new Date(value);
  if (!dayOnly && (!at || Number.isNaN(at.getTime()))) return MISSING;
  const machine = dayOnly ? (value as string) : at!.toISOString();
  return (
    <time dateTime={machine} className={cn("tabular-nums whitespace-nowrap", className)}>
      {text}
    </time>
  );
}
