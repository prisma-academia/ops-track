import React, { useId } from "react";
import { Cylinder, Droplets, Gauge, Moon, Package, Thermometer } from "lucide-react";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";

interface AssetTankProps {
  currentLitres: number;
  maxCapacity: number;
  label?: string;
  type?: "fuel" | "gas";
  lossDeduction?: number;
  lossLitres?: number;
  waterLevel?: number | null;
  temperature?: number | null;
  lastClosingDip?: number | null;
  lastClosingAt?: string | null;
  variant?: "default" | "compact";
  layout?: "station" | "fleet";
  productLabel?: string | null;
  rightSide?: React.ReactNode;
  className?: string;
}

type StatRow = {
  icon: typeof Gauge;
  label: string;
  value: string;
  valueClass?: string;
  hint?: string | null;
};

function fmtVolume(n: number, unit: string) {
  return `${n.toLocaleString("en-NG", { maximumFractionDigits: 2 })} ${unit}`;
}

function StatsCard({ rows }: { rows: StatRow[] }) {
  return (
    <div className="w-full rounded-lg bg-muted/60 dark:bg-muted/40 border border-border/70 overflow-hidden">
      {rows.map((row, index) => {
        const Icon = row.icon;
        return (
          <div
            key={row.label}
            className={cn(
              "flex items-center justify-between gap-3 px-3 py-2",
              index > 0 && "border-t border-border/70"
            )}
          >
            <span className="flex items-center gap-2 min-w-0 text-[11px] text-muted-foreground">
              <span className="size-6 rounded-md bg-background/80 border border-border/60 flex items-center justify-center shrink-0">
                <Icon className="size-3.5" />
              </span>
              <span className="truncate">{row.label}</span>
            </span>
            <span className="text-right min-w-0">
              <span className={cn("block font-mono text-[11px] font-semibold text-foreground", row.valueClass)}>
                {row.value}
              </span>
              {row.hint ? (
                <span className="block text-[9px] text-muted-foreground truncate">{row.hint}</span>
              ) : null}
            </span>
          </div>
        );
      })}
    </div>
  );
}

export const AssetTank: React.FC<AssetTankProps> = ({
  currentLitres,
  maxCapacity,
  label = "Asset Storage Tank",
  type = "fuel",
  lossDeduction,
  lossLitres,
  waterLevel,
  temperature,
  lastClosingDip,
  lastClosingAt,
  variant = "default",
  layout = "station",
  rightSide,
  className,
}) => {
  const uid = useId().replace(/:/g, "");
  const unit = type === "gas" ? "KG" : "L";
  const safeLitres = Number.isFinite(currentLitres) ? Math.max(0, currentLitres) : 0;
  const percentage = maxCapacity > 0 ? Math.min(Math.max((safeLitres / maxCapacity) * 100, 0), 100) : 0;
  const isCompact = variant === "compact";
  const isFleet = layout === "fleet";

  let liquidColor = `url(#liquid-green-${uid})`;
  let textThemeColor = "text-emerald-600 dark:text-emerald-400";
  let badgeStyle = "bg-emerald-500/10 text-emerald-500 border-emerald-500/20";
  let statusLabel = "SAFE";

  if (percentage <= 20) {
    liquidColor = `url(#liquid-red-${uid})`;
    textThemeColor = "text-rose-600 dark:text-rose-400";
    badgeStyle = "bg-rose-500/10 text-rose-500 border-rose-500/20";
    statusLabel = "CRITICAL";
  } else if (percentage <= 50) {
    liquidColor = `url(#liquid-amber-${uid})`;
    textThemeColor = "text-amber-600 dark:text-amber-500";
    badgeStyle = "bg-amber-500/10 text-amber-500 border-amber-500/20";
    statusLabel = "LOW";
  }

  const stationStats: StatRow[] = [
    { icon: Gauge, label: "Level", value: fmtVolume(safeLitres, unit), valueClass: textThemeColor },
    { icon: Cylinder, label: "Capacity", value: fmtVolume(maxCapacity, unit) },
    { icon: Droplets, label: "Water level", value: waterLevel == null ? "—" : fmtVolume(Number(waterLevel), unit) },
    { icon: Thermometer, label: "Temperature", value: temperature == null ? "—" : `${Number(temperature).toLocaleString()}°C` },
    {
      icon: Moon,
      label: "Last closing dip",
      value: lastClosingDip == null ? "—" : fmtVolume(Number(lastClosingDip), unit),
      hint: lastClosingAt,
    },
  ];

  if (lossLitres !== undefined && lossLitres > 0) {
    stationStats.push({
      icon: Droplets,
      label: "Loss volume",
      value: fmtVolume(lossLitres, unit),
      valueClass: "text-rose-600 dark:text-rose-400",
    });
  } else if (lossDeduction !== undefined && lossDeduction > 0) {
    stationStats.push({
      icon: Droplets,
      label: "Loss deduction",
      value: `₦${lossDeduction.toLocaleString("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
      valueClass: "text-rose-600 dark:text-rose-400",
    });
  }

  const fleetStats: StatRow[] = [
    { icon: Cylinder, label: "Capacity", value: fmtVolume(maxCapacity, unit) },
    { icon: Package, label: "Remaining in tank", value: fmtVolume(safeLitres, unit), valueClass: textThemeColor },
    { icon: Droplets, label: "Water level", value: fmtVolume(0, unit) },
  ];

  const defs = (
    <defs>
      <linearGradient id={`shell-${uid}`} x1="0%" y1="0%" x2="100%" y2="0%">
        <stop offset="0%" stopColor="#64748b" stopOpacity="0.95" />
        <stop offset="35%" stopColor="#cbd5e1" stopOpacity="0.7" />
        <stop offset="100%" stopColor="#475569" stopOpacity="0.95" />
      </linearGradient>
      <linearGradient id={`shell-v-${uid}`} x1="0%" y1="0%" x2="100%" y2="0%">
        <stop offset="0%" stopColor="#64748b" stopOpacity="0.95" />
        <stop offset="45%" stopColor="#e2e8f0" stopOpacity="0.55" />
        <stop offset="100%" stopColor="#475569" stopOpacity="0.95" />
      </linearGradient>
      <linearGradient id={`shell-inner-${uid}`} x1="0%" y1="0%" x2="0%" y2="100%">
        <stop offset="0%" stopColor="#ffffff" stopOpacity="0.22" />
        <stop offset="100%" stopColor="#0f172a" stopOpacity="0.16" />
      </linearGradient>
      <linearGradient id={`liquid-green-${uid}`} x1="0%" y1="0%" x2={isFleet ? "100%" : "0%"} y2={isFleet ? "0%" : "100%"}>
        <stop offset="0%" stopColor="#34d399" />
        <stop offset="55%" stopColor="#10b981" />
        <stop offset="100%" stopColor="#065f46" />
      </linearGradient>
      <linearGradient id={`liquid-amber-${uid}`} x1="0%" y1="0%" x2={isFleet ? "100%" : "0%"} y2={isFleet ? "0%" : "100%"}>
        <stop offset="0%" stopColor="#fbbf24" />
        <stop offset="55%" stopColor="#f59e0b" />
        <stop offset="100%" stopColor="#92400e" />
      </linearGradient>
      <linearGradient id={`liquid-red-${uid}`} x1="0%" y1="0%" x2={isFleet ? "100%" : "0%"} y2={isFleet ? "0%" : "100%"}>
        <stop offset="0%" stopColor="#f87171" />
        <stop offset="55%" stopColor="#ef4444" />
        <stop offset="100%" stopColor="#991b1b" />
      </linearGradient>
    </defs>
  );

  const stationHull = "M 58 36 A 52 14 0 0 1 162 36 L 162 186 A 52 14 0 0 1 58 186 Z";
  const fleetHull = "M 56 40 H 280 A 48 48 0 0 1 280 136 H 56 A 48 48 0 0 1 56 40 Z";

  const stationFillColor =
    percentage <= 20
      ? "from-rose-400 via-rose-500 to-rose-700"
      : percentage <= 50
        ? "from-amber-300 via-amber-500 to-amber-700"
        : "from-emerald-400 via-emerald-500 to-emerald-700";

  const stationWaveHex =
    percentage <= 20 ? "#fb7185" : percentage <= 50 ? "#fbbf24" : "#34d399";

  const StationSvg = (
    <div
      className={cn(
        "relative mx-auto w-[108px] overflow-hidden rounded-[26px] border border-border/80 bg-muted/40 shadow-inner",
        isCompact ? "h-40" : "h-44"
      )}
    >
      {/* Glass highlight sheen */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-y-2 left-2 z-20 w-2 rounded-full bg-gradient-to-b from-white/55 via-white/15 to-transparent"
      />

      {/* Top icon badge (Cofra jar style) */}
      <div className="pointer-events-none absolute top-3.5 left-1/2 z-20 flex size-8 -translate-x-1/2 items-center justify-center rounded-full bg-white text-slate-900 shadow-sm ring-1 ring-black/5">
        {type === "gas" ? (
          <Gauge className="size-4" />
        ) : (
          <Droplets className="size-4" />
        )}
      </div>

      {/* Animated liquid fill with dual SVG waves */}
      <div
        className="absolute inset-x-0 bottom-0 transition-all duration-1000 ease-out"
        style={{ height: `${percentage}%` }}
      >
        {percentage > 0 && (
          <>
            {/* Back translucent wave */}
            <svg
              aria-hidden
              viewBox="0 0 240 20"
              preserveAspectRatio="none"
              className="animate-tank-wave-slow pointer-events-none absolute -top-[10px] left-0 h-3 w-[200%]"
            >
              <path
                d="M0 10 Q 30 0, 60 10 T 120 10 T 180 10 T 240 10 V 20 H 0 Z"
                fill={stationWaveHex}
                fillOpacity="0.45"
              />
            </svg>
            {/* Front wave */}
            <svg
              aria-hidden
              viewBox="0 0 240 20"
              preserveAspectRatio="none"
              className="animate-tank-wave pointer-events-none absolute -top-[8px] left-0 h-3 w-[200%]"
            >
              <path
                d="M0 10 Q 30 18, 60 10 T 120 10 T 180 10 T 240 10 V 20 H 0 Z"
                fill={stationWaveHex}
                fillOpacity="0.95"
              />
            </svg>
            {/* Solid liquid body */}
            <div className={cn("size-full bg-gradient-to-b", stationFillColor)} />
          </>
        )}
      </div>

      {/* Bottom centered percentage pill (Cofra jar style) */}
      <div className="pointer-events-none absolute bottom-3.5 left-1/2 z-20 -translate-x-1/2 rounded-full bg-white px-2.5 py-0.5 font-mono text-[11px] font-bold text-slate-900 shadow-sm ring-1 ring-black/5 tabular-nums">
        {percentage.toFixed(0)}%
      </div>
    </div>
  );

  const fleetFillColor =
    percentage <= 20
      ? "from-rose-400 via-rose-500 to-rose-700"
      : percentage <= 50
        ? "from-amber-300 via-amber-500 to-amber-700"
        : "from-emerald-400 via-emerald-500 to-emerald-700";

  const fleetWaveHex =
    percentage <= 20 ? "#fb7185" : percentage <= 50 ? "#fbbf24" : "#34d399";

  const FleetSvg = (
    <div className="relative mx-auto w-full max-w-[320px]">
      <div className="relative h-[108px] w-full overflow-hidden rounded-[54px] border border-border/80 bg-muted/40 shadow-inner">
        {/* Glass top sheen */}
        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-8 top-2 z-20 h-2 rounded-full bg-gradient-to-r from-transparent via-white/45 to-transparent"
        />

        {/* Animated liquid fill dropping vertically */}
        <div
          className="absolute inset-x-0 bottom-0 transition-all duration-1000 ease-out"
          style={{ height: `${percentage}%` }}
        >
          {percentage > 0 && (
            <>
              {/* Back translucent wave */}
              <svg
                aria-hidden
                viewBox="0 0 240 20"
                preserveAspectRatio="none"
                className="animate-tank-wave-slow pointer-events-none absolute -top-[10px] left-0 h-3 w-[200%]"
              >
                <path
                  d="M0 10 Q 30 0, 60 10 T 120 10 T 180 10 T 240 10 V 20 H 0 Z"
                  fill={fleetWaveHex}
                  fillOpacity="0.45"
                />
              </svg>
              {/* Front wave */}
              <svg
                aria-hidden
                viewBox="0 0 240 20"
                preserveAspectRatio="none"
                className="animate-tank-wave pointer-events-none absolute -top-[8px] left-0 h-3 w-[200%]"
              >
                <path
                  d="M0 10 Q 30 18, 60 10 T 120 10 T 180 10 T 240 10 V 20 H 0 Z"
                  fill={fleetWaveHex}
                  fillOpacity="0.95"
                />
              </svg>
              {/* Solid liquid body */}
              <div className={cn("size-full bg-gradient-to-b", fleetFillColor)} />
            </>
          )}
        </div>

        {/* Centered percentage pill */}
        <div className="pointer-events-none absolute top-1/2 left-1/2 z-20 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white px-3 py-1 font-mono text-xs font-bold text-slate-900 shadow-sm ring-1 ring-black/5 tabular-nums">
          {percentage.toFixed(0)}%
        </div>
      </div>

      {/* Vertical level ticks along the right edge */}
      <div className="mt-2 flex items-center justify-between px-6 font-mono text-[10px] text-muted-foreground tabular-nums">
        <span>0%</span>
        <span>25%</span>
        <span>50%</span>
        <span>75%</span>
        <span>100%</span>
      </div>
    </div>
  );

  return (
    <div
      className={cn(
        "flex flex-col items-center gap-3 p-4 bg-card border border-border rounded-xl shadow-xs text-card-foreground w-full",
        !isCompact && "p-6 gap-4",
        className
      )}
    >
      <div className="flex items-center justify-between w-full gap-2">
        <div className="min-w-0">
          {!isCompact && (
            <span className="text-[10px] uppercase font-bold tracking-wider text-muted-foreground">
              {isFleet ? "Truck Storage" : type === "gas" ? "Gas Storage" : "Fuel Storage"}
            </span>
          )}
          <h4 className="font-semibold text-sm leading-tight text-foreground truncate">{label}</h4>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <span className={cn("px-2 py-0.5 rounded-full text-[10px] font-mono font-bold border", badgeStyle)}>
            {percentage.toFixed(0)}%
          </span>
          {!isCompact && (
            <Badge variant="outline" className={cn("text-[9px] font-bold px-2 py-0 border-none", badgeStyle)}>
              {statusLabel}
            </Badge>
          )}
        </div>
      </div>

      <div className="flex w-full items-center justify-center gap-4">
        <div className={cn("relative", isFleet ? "w-full max-w-[320px]" : rightSide ? "w-[60%] max-w-[150px]" : "w-[72%] max-w-[196px]")}>
          {isFleet ? FleetSvg : StationSvg}
        </div>
        {rightSide && <div className="shrink-0">{rightSide}</div>}
      </div>
      <StatsCard rows={isFleet ? fleetStats : stationStats} />
    </div>
  );
};
