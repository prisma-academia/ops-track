"use client";

import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";

export type ProBadgeTone =
  | "neutral"
  | "info"
  | "purple"
  | "indigo"
  | "sky"
  | "success"
  | "warning"
  | "danger";

const BADGE_TONES: Record<ProBadgeTone, { wrap: string; dot: string }> = {
  neutral: {
    wrap: "bg-stone-500/10 text-stone-700 ring-stone-500/20 dark:text-stone-300",
    dot: "bg-stone-500 dark:bg-stone-400",
  },
  info: {
    wrap: "bg-blue-500/10 text-blue-700 ring-blue-500/20 dark:text-blue-300",
    dot: "bg-blue-600 dark:bg-blue-400",
  },
  purple: {
    wrap: "bg-violet-500/10 text-violet-700 ring-violet-500/20 dark:text-violet-300",
    dot: "bg-violet-600 dark:bg-violet-400",
  },
  indigo: {
    wrap: "bg-indigo-500/10 text-indigo-700 ring-indigo-500/20 dark:text-indigo-300",
    dot: "bg-indigo-600 dark:bg-indigo-400",
  },
  sky: {
    wrap: "bg-sky-500/10 text-sky-700 ring-sky-500/20 dark:text-sky-300",
    dot: "bg-sky-600 dark:bg-sky-400",
  },
  success: {
    wrap: "bg-emerald-500/10 text-emerald-700 ring-emerald-500/25 dark:text-emerald-300",
    dot: "bg-emerald-600 dark:bg-emerald-400",
  },
  warning: {
    wrap: "bg-amber-500/10 text-amber-700 ring-amber-500/25 dark:text-amber-300",
    dot: "bg-amber-500 dark:bg-amber-400",
  },
  danger: {
    wrap: "bg-rose-500/10 text-rose-700 ring-rose-500/25 dark:text-rose-300",
    dot: "bg-rose-600 dark:bg-rose-400",
  },
};

export function ProStatusBadge({
  label,
  tone = "neutral",
  icon,
  className,
  showDot = true,
}: {
  label: string;
  tone?: ProBadgeTone;
  icon?: ReactNode;
  className?: string;
  showDot?: boolean;
}) {
  const styles = BADGE_TONES[tone];
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-semibold capitalize ring-1 ring-inset whitespace-nowrap",
        styles.wrap,
        className
      )}
    >
      {icon ? (
        <span className="shrink-0 flex items-center">{icon}</span>
      ) : (
        showDot && (
          <span className={cn("size-1.5 shrink-0 rounded-full", styles.dot)} aria-hidden />
        )
      )}
      {label}
    </span>
  );
}

export function ProEntityCell({
  title,
  subtitle,
  leading,
  badge,
  className,
}: {
  title: string;
  subtitle?: string;
  leading?: ReactNode;
  badge?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex items-center gap-3 py-0.5 min-w-0 max-w-[260px]", className)}>
      {leading && (
        <div className="flex size-9 shrink-0 items-center justify-center rounded-xl border border-border/70 bg-muted/40 overflow-hidden">
          {leading}
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="truncate text-sm font-semibold text-foreground" title={title}>
            {title}
          </span>
          {badge}
        </div>
        {subtitle && (
          <span
            className="truncate text-[11px] uppercase tracking-wide text-muted-foreground"
            title={subtitle}
          >
            {subtitle}
          </span>
        )}
      </div>
    </div>
  );
}

export type ProProgressSegment = {
  percent: number;
  className: string;
};

export function ProProgressCell({
  value,
  percent,
  segments,
  footnote,
  footnoteClassName,
  barClassName = "bg-[image:var(--primary-gradient)]",
  className,
}: {
  value: string;
  percent: number;
  segments?: ProProgressSegment[];
  footnote?: string;
  footnoteClassName?: string;
  barClassName?: string;
  className?: string;
}) {
  const clamped = Math.min(100, Math.max(0, percent));
  const resolvedSegments: ProProgressSegment[] =
    segments && segments.length > 0
      ? segments.filter((s) => s.percent > 0)
      : clamped > 0
        ? [{ percent: clamped, className: barClassName }]
        : [];

  return (
    <div className={cn("flex min-w-[140px] flex-col gap-1 py-0.5", className)}>
      <div className="flex items-baseline justify-between gap-2">
        <span className="font-mono text-xs font-semibold tabular-nums text-foreground">
          {value}
        </span>
        <span className="font-mono text-[10px] font-semibold tabular-nums text-muted-foreground">
          {clamped}%
        </span>
      </div>
      <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-muted">
        {resolvedSegments.map((seg, i) => (
          <div
            key={i}
            className={cn("h-full transition-all duration-300", seg.className)}
            style={{ width: `${Math.min(100, Math.max(0, seg.percent))}%` }}
          />
        ))}
      </div>
      {footnote && (
        <span className={cn("truncate text-[10px] leading-tight text-muted-foreground", footnoteClassName)}>
          {footnote}
        </span>
      )}
    </div>
  );
}

export function ProSignalProgress({
  percent,
  valueLabel,
  activeBarClassName = "bg-amber-500",
  inactiveBarClassName = "bg-muted-foreground/20",
  className,
}: {
  percent: number;
  valueLabel?: string;
  activeBarClassName?: string;
  inactiveBarClassName?: string;
  className?: string;
}) {
  const clamped = Math.min(100, Math.max(0, Math.round(percent)));
  const totalBars = 5;
  const filledBars = clamped === 0 ? 0 : Math.min(totalBars, Math.ceil((clamped / 100) * totalBars));
  const heights = [6, 8, 10, 12, 14];

  return (
    <div className={cn("inline-flex items-center gap-2 whitespace-nowrap", className)}>
      <div className="flex items-end gap-[2.5px] h-[14px]" aria-hidden>
        {heights.map((h, i) => (
          <span
            key={i}
            className={cn(
              "w-[3.5px] rounded-full transition-colors",
              i < filledBars ? activeBarClassName : inactiveBarClassName
            )}
            style={{ height: h }}
          />
        ))}
      </div>
      <span className="font-mono text-xs font-semibold tabular-nums text-foreground">
        {clamped}%
      </span>
      {valueLabel && (
        <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
          {valueLabel}
        </span>
      )}
    </div>
  );
}

export function ProWaitlistProgress({
  label,
  percent,
  valueLabel,
  dotClassName = "bg-emerald-500",
  barClassName = "bg-foreground",
  className,
}: {
  label: string;
  percent: number;
  valueLabel?: string;
  dotClassName?: string;
  barClassName?: string;
  className?: string;
}) {
  const clamped = Math.min(100, Math.max(0, Math.round(percent)));
  return (
    <div className={cn("flex min-w-[120px] flex-col gap-1.5 py-0.5", className)}>
      <div className="inline-flex items-center gap-1.5 whitespace-nowrap">
        <span className={cn("size-1.5 shrink-0 rounded-full", dotClassName)} aria-hidden />
        <span className="text-xs font-medium text-foreground">{label}</span>
      </div>
      <div className="flex items-center gap-2">
        <div className="h-1.5 w-14 overflow-hidden rounded-full bg-muted">
          <div
            className={cn("h-full rounded-full transition-all duration-300", barClassName)}
            style={{ width: `${clamped}%` }}
          />
        </div>
        <span className="font-mono text-[11px] tabular-nums text-muted-foreground whitespace-nowrap">
          {valueLabel ?? `${clamped}%`}
        </span>
      </div>
    </div>
  );
}

export function ProRouteProgress({
  origin,
  destination,
  percent,
  statusIcon,
  dotClassName = "bg-teal-500",
  trackFillClassName = "bg-[image:var(--primary-gradient)]",
  pinClassName = "text-emerald-600 dark:text-emerald-400",
  className,
}: {
  origin: string;
  destination: string;
  percent: number;
  statusIcon?: ReactNode;
  dotClassName?: string;
  trackFillClassName?: string;
  pinClassName?: string;
  className?: string;
}) {
  const clamped = Math.min(100, Math.max(0, Math.round(percent)));
  return (
    <div className={cn("flex min-w-[180px] max-w-[240px] flex-col gap-1.5 py-0.5", className)}>
      <div className="flex items-center justify-between gap-2 text-[11px] font-medium text-foreground">
        <span className="truncate" title={origin}>
          {origin}
        </span>
        <span className="truncate text-right text-muted-foreground" title={destination}>
          {destination}
        </span>
      </div>
      <div className="flex items-center gap-1.5">
        <span className={cn("size-2 shrink-0 rounded-full ring-2 ring-background", dotClassName)} aria-hidden />
        <div className="relative h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
          <div
            className={cn("h-full rounded-full transition-all duration-300", trackFillClassName)}
            style={{ width: `${clamped}%` }}
          />
        </div>
        <span className={cn("flex shrink-0 items-center", pinClassName)} aria-hidden>
          {statusIcon}
        </span>
      </div>
    </div>
  );
}

export type ProStepItem = {
  label: string;
  state: "done" | "active" | "todo";
};

export function ProStepProgress({
  steps,
  className,
}: {
  steps: ProStepItem[];
  className?: string;
}) {
  return (
    <div className={cn("flex min-w-[210px] items-start py-0.5", className)}>
      {steps.map((step, idx) => {
        const nextState = idx < steps.length - 1 ? steps[idx + 1].state : null;
        const isLineComplete = nextState === "done";
        const isLineActive = nextState === "active";

        return (
          <div key={step.label} className="relative flex flex-1 flex-col items-center gap-1.5">
            {idx < steps.length - 1 && (
              <div className="absolute top-[7px] left-1/2 h-[2px] w-full bg-muted">
                <div
                  className={cn(
                    "h-full transition-all duration-300",
                    isLineComplete
                      ? "w-full bg-emerald-500"
                      : isLineActive
                        ? "w-1/2 bg-sky-500"
                        : "w-0"
                  )}
                />
              </div>
            )}

            <span
              className={cn(
                "relative z-10 flex size-4 items-center justify-center rounded-full text-[9px] font-bold transition-colors",
                step.state === "done" && "bg-emerald-500 text-white",
                step.state === "active" && "bg-sky-500 text-white",
                step.state === "todo" && "bg-muted text-muted-foreground ring-1 ring-border/70"
              )}
            >
              {step.state === "done" ? (
                <svg viewBox="0 0 12 12" className="size-2.5" fill="none" aria-hidden>
                  <path
                    d="M2.5 6.2 4.8 8.5 9.5 3.5"
                    stroke="currentColor"
                    strokeWidth="1.9"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              ) : (
                <span className="size-1.5 rounded-full bg-current" />
              )}
            </span>

            <span
              className={cn(
                "text-[10px] leading-none font-medium whitespace-nowrap",
                step.state === "todo" ? "text-muted-foreground" : "text-foreground"
              )}
            >
              {step.label}
            </span>
          </div>
        );
      })}
    </div>
  );
}

export function ProMetricCell({
  value,
  sublabel,
  align = "left",
  className,
}: {
  value: string;
  sublabel?: string;
  align?: "left" | "right";
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex flex-col gap-0.5 py-0.5",
        align === "right" && "items-end text-right",
        className
      )}
    >
      <span className="font-mono text-sm font-semibold tabular-nums text-foreground">
        {value}
      </span>
      {sublabel && (
        <span className="text-[11px] text-muted-foreground">{sublabel}</span>
      )}
    </div>
  );
}

export function ProCountPill({
  icon,
  count,
  label,
  className,
}: {
  icon?: ReactNode;
  count: number | string;
  label?: string;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex h-6 items-center gap-1.5 rounded-full border border-border/70 bg-muted/40 px-2.5 text-[11px] font-semibold text-foreground whitespace-nowrap",
        className
      )}
    >
      {icon}
      <span className="tabular-nums">{count}</span>
      {label && <span className="font-normal text-muted-foreground">{label}</span>}
    </span>
  );
}

export function ProDateCell({
  date,
  relative,
  className,
}: {
  date: string;
  relative?: string;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-col gap-0.5 py-0.5 whitespace-nowrap", className)}>
      <span className="text-xs font-medium text-foreground tabular-nums">{date}</span>
      {relative && <span className="text-[11px] text-muted-foreground">{relative}</span>}
    </div>
  );
}

export type ProStatItem = {
  title: string;
  value: string;
  subtext?: string;
  tooltip?: string;
  icon: ReactNode;
  iconWrapClassName?: string;
  progress?: number;
  progressClassName?: string;
  featured?: boolean;
};

export function ProStatsGrid({
  items,
  className,
}: {
  items: ProStatItem[];
  className?: string;
}) {
  return (
    <div
      className={cn(
        "grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5",
        className
      )}
    >
      {items.map((item) => {
        const card = (
          <div
            className={cn(
              "group relative flex h-full flex-col justify-between gap-3 overflow-hidden rounded-2xl border p-4 transition-all duration-200",
              item.featured
                ? "border-transparent bg-[image:var(--primary-hero-gradient)] text-primary-foreground shadow-sm"
                : "border-border/70 bg-card text-card-foreground shadow-xs hover:border-border"
            )}
          >
            {item.featured && (
              <div
                aria-hidden
                className="pointer-events-none absolute inset-0 bg-[radial-gradient(80%_70%_at_100%_100%,rgba(255,255,255,0.18),transparent_60%)]"
              />
            )}
            <div className="relative flex items-start justify-between gap-2">
              <div className="flex min-w-0 flex-col gap-1">
                <span
                  className={cn(
                    "text-[11px] font-semibold uppercase tracking-wider",
                    item.featured ? "text-primary-foreground/80" : "text-muted-foreground"
                  )}
                >
                  {item.title}
                </span>
                <span className="truncate font-mono text-xl font-bold tracking-tight tabular-nums">
                  {item.value}
                </span>
              </div>
              <div
                className={cn(
                  "flex size-9 shrink-0 items-center justify-center rounded-xl",
                  item.featured
                    ? "bg-white/15 text-primary-foreground ring-1 ring-white/20"
                    : item.iconWrapClassName ?? "bg-muted text-muted-foreground ring-1 ring-border/60"
                )}
              >
                {item.icon}
              </div>
            </div>

            {(item.subtext || item.progress !== undefined) && (
              <div className="relative flex flex-col gap-1.5">
                {item.progress !== undefined && (
                  <div
                    className={cn(
                      "h-1.5 w-full overflow-hidden rounded-full",
                      item.featured ? "bg-white/20" : "bg-muted"
                    )}
                  >
                    <div
                      className={cn(
                        "h-full rounded-full transition-all duration-300",
                        item.featured ? "bg-white/90" : item.progressClassName ?? "bg-primary"
                      )}
                      style={{ width: `${Math.min(100, Math.max(0, item.progress))}%` }}
                    />
                  </div>
                )}
                {item.subtext && (
                  <span
                    className={cn(
                      "truncate text-[11px] tabular-nums",
                      item.featured ? "text-primary-foreground/80" : "text-muted-foreground"
                    )}
                  >
                    {item.subtext}
                  </span>
                )}
              </div>
            )}
          </div>
        );

        if (!item.tooltip) return <div key={item.title}>{card}</div>;
        return (
          <Tooltip key={item.title}>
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
