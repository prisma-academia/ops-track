"use client";

import { useMemo } from "react";
import { weeklyVolume, type FuelOrderLike } from "./client-dashboard-model";

/**
 * Client island: weekday buckets depend on the viewer's clock zone, so the
 * bars are worked out in the browser, as before.
 */
export function WeeklyVolumeChart({ orders }: { orders: FuelOrderLike[] }) {
  const weeklyData = useMemo(() => weeklyVolume(orders, new Date()), [orders]);
  return (
    <div className="space-y-2 pt-2">
      <div className="flex items-end justify-between gap-2 sm:gap-4 h-28 sm:h-32 px-2 pb-1">
        {weeklyData.map((item, i) => (
          <div key={i} className="flex-1 flex flex-col items-center gap-2 h-full justify-end group">
            <div
              style={{ height: `${item.heightPercent}%` }}
              className={`w-full max-w-[42px] rounded-lg transition-all duration-300 relative ${
                item.isPeak ? "bg-primary shadow-xs ring-2 ring-primary/30" : "bg-muted/70 group-hover:bg-muted"
              }`}
            >
              <div className="absolute -top-7 left-1/2 -translate-x-1/2 opacity-0 group-hover:opacity-100 transition-opacity bg-popover text-popover-foreground text-xs font-mono px-1.5 py-0.5 rounded shadow-sm pointer-events-none whitespace-nowrap z-10 border border-border">
                {item.liters > 0 ? `${item.liters} L` : `${item.day}`}
              </div>
            </div>
            <span className={`text-xs font-mono ${item.isPeak ? "font-bold text-primary" : "text-muted-foreground"}`}>{item.day}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
