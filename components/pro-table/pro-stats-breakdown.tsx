"use client";

import { ArrowUpRight } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";

export type ProBreakdownSegment = {
  key: string;
  label: string;
  percent: number;
  valueLabel: string;
  colorClass: string;
  tooltip?: string;
};

export function ProStatsBreakdown({
  title,
  totalValue,
  distributionLabel,
  segments,
  className,
}: {
  title: string;
  totalValue: string;
  distributionLabel?: string;
  segments: ProBreakdownSegment[];
  className?: string;
}) {
  const totalPct = segments.reduce((sum, s) => sum + Math.max(0, s.percent), 0);

  return (
    <div
      className={cn(
        "rounded-2xl border border-border/70 bg-card p-5 shadow-xs space-y-5",
        className
      )}
    >
      {/* Top total */}
      <div className="space-y-1">
        <p className="text-xs font-medium text-muted-foreground">{title}</p>
        <p className="text-3xl font-bold tracking-tight text-foreground tabular-nums">
          {totalValue}
        </p>
      </div>

      {/* Distribution bar */}
      <div className="space-y-2.5">
        {distributionLabel && (
          <p className="text-xs font-medium text-muted-foreground">
            {distributionLabel}
          </p>
        )}
        <div className="flex h-2 w-full overflow-hidden rounded-full bg-muted">
          {segments.map((seg) => {
            const width = totalPct > 0 ? (Math.max(0, seg.percent) / totalPct) * 100 : 0;
            if (width <= 0) return null;
            return (
              <div
                key={seg.key}
                className={cn("h-full transition-all duration-300", seg.colorClass)}
                style={{ width: `${width}%` }}
                title={`${seg.label}: ${seg.percent.toFixed(1)}% (${seg.valueLabel})`}
              />
            );
          })}
        </div>
      </div>

      {/* Sub-cards */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {segments.map((seg) => {
          const card = (
            <div className="group flex items-center justify-between gap-3 rounded-xl border border-border/70 bg-background/40 px-4 py-3.5 transition-colors hover:bg-muted/40">
              <div className="flex items-center gap-3 min-w-0">
                <span
                  className={cn("h-9 w-1 shrink-0 rounded-full", seg.colorClass)}
                  aria-hidden
                />
                <div className="min-w-0 space-y-1">
                  <p className="truncate text-sm font-medium text-foreground">
                    {seg.label}
                  </p>
                  <p className="truncate text-xs tabular-nums">
                    <span className="font-bold text-foreground">
                      {seg.percent.toFixed(1)}%
                    </span>
                    <span className="text-muted-foreground"> - {seg.valueLabel}</span>
                  </p>
                </div>
              </div>
              <ArrowUpRight className="size-4 shrink-0 text-muted-foreground/70 transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5 group-hover:text-foreground" />
            </div>
          );

          if (!seg.tooltip) return <div key={seg.key}>{card}</div>;
          return (
            <Tooltip key={seg.key}>
              <TooltipTrigger asChild>
                <div className="cursor-default">{card}</div>
              </TooltipTrigger>
              <TooltipContent className="font-mono text-xs px-3 py-1.5">
                {seg.tooltip}
              </TooltipContent>
            </Tooltip>
          );
        })}
      </div>
    </div>
  );
}
