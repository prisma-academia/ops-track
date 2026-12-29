"use client";

import { cn } from "@/lib/utils";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";

export type ProRingStatItem = {
  key: string;
  title: string;
  badge?: string;
  percent: number;
  ringColor: string;
  primaryLabel: string;
  primaryValue: string;
  secondaryLabel: string;
  secondaryValue: string;
  barColorClass: string;
  tooltip?: string;
};

function DonutRing({
  percent,
  color,
  size = 86,
  stroke = 7,
}: {
  percent: number;
  color: string;
  size?: number;
  stroke?: number;
}) {
  const clamped = Math.min(100, Math.max(0, percent));
  const r = (size - stroke) / 2;
  const circumference = 2 * Math.PI * r;
  const offset = circumference * (1 - clamped / 100);

  return (
    <div
      className="relative flex shrink-0 items-center justify-center"
      style={{ width: size, height: size }}
    >
      <svg width={size} height={size} className="-rotate-90" aria-hidden>
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke="currentColor"
          strokeWidth={stroke}
          className="text-muted"
        />
        {clamped > 0 && (
          <circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill="none"
            stroke={color}
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={offset}
            className="transition-all duration-500 ease-out"
          />
        )}
      </svg>
      <span className="absolute text-sm font-bold tracking-tight tabular-nums text-foreground">
        {Math.round(clamped)}%
      </span>
    </div>
  );
}

export function ProRingStatsGrid({
  items,
  className,
}: {
  items: ProRingStatItem[];
  className?: string;
}) {
  return (
    <div
      className={cn(
        "grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4",
        className
      )}
    >
      {items.map((item) => {
        const card = (
          <div className="flex h-full flex-col justify-between gap-4 rounded-2xl border border-border/70 bg-card p-5 shadow-xs transition-colors hover:border-border">
            <div className="flex items-center justify-between gap-2">
              <h3 className="truncate text-sm font-medium text-foreground">
                {item.title}
              </h3>
              {item.badge && (
                <span className="inline-flex shrink-0 items-center rounded-full border border-border/70 bg-background px-2.5 py-0.5 text-[11px] font-medium text-muted-foreground">
                  {item.badge}
                </span>
              )}
            </div>

            <div className="flex items-center justify-between gap-4">
              <div className="flex min-w-0 flex-1 flex-col gap-2.5">
                <div className="flex items-center gap-2.5">
                  <span
                    className={cn("h-8 w-1 shrink-0 rounded-full", item.barColorClass)}
                    aria-hidden
                  />
                  <div className="min-w-0">
                    <p className="truncate text-[11px] text-muted-foreground">
                      {item.primaryLabel}
                    </p>
                    <p className="truncate text-base font-bold leading-tight tracking-tight tabular-nums text-foreground">
                      {item.primaryValue}
                    </p>
                  </div>
                </div>

                <div className="h-px w-full bg-border/60" />

                <div className="flex items-center gap-2.5">
                  <span
                    className="h-8 w-1 shrink-0 rounded-full bg-muted-foreground/30"
                    aria-hidden
                  />
                  <div className="min-w-0">
                    <p className="truncate text-[11px] text-muted-foreground">
                      {item.secondaryLabel}
                    </p>
                    <p className="truncate text-base font-bold leading-tight tracking-tight tabular-nums text-foreground">
                      {item.secondaryValue}
                    </p>
                  </div>
                </div>
              </div>

              <DonutRing percent={item.percent} color={item.ringColor} />
            </div>
          </div>
        );

        if (!item.tooltip) return <div key={item.key}>{card}</div>;
        return (
          <Tooltip key={item.key}>
            <TooltipTrigger asChild>
              <div className="cursor-default">{card}</div>
            </TooltipTrigger>
            <TooltipContent className="font-mono text-xs px-3 py-1.5">
              {item.tooltip}
            </TooltipContent>
          </Tooltip>
        );
      })}
    </div>
  );
}
