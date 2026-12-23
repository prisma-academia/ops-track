// Server component (UX-007): the last 7 days of fills, bucketed on the server
// in the tenant time zone, so the server and the browser render the same bars.
import type { WeeklyActivity } from "./client-dashboard-model";
import { formatLitres } from "@/lib/format";

export function WeeklyVolumeChart({ days }: { days: WeeklyActivity["days"] }) {
  const empty = days.every((d) => d.liters === 0);
  return (
    <div className="space-y-2 pt-2">
      <div className="flex items-end justify-between gap-2 sm:gap-4 h-28 sm:h-32 px-2 pb-1" role="img" aria-label={empty ? "No fills in the last 7 days" : `Litres per day, last 7 days: ${days.map((d) => `${d.day} ${formatLitres(d.liters)}`).join(", ")}`}>
        {days.map((item) => (
          <div key={item.date} className="flex-1 flex flex-col items-center gap-2 h-full justify-end group">
            <div
              style={{ height: `${item.heightPercent}%` }}
              className={`w-full max-w-[42px] rounded-lg transition-all duration-300 relative ${
                item.isPeak ? "bg-primary shadow-xs ring-2 ring-primary/30" : "bg-muted/70 group-hover:bg-muted"
              }`}
            >
              <div className="absolute -top-7 left-1/2 -translate-x-1/2 opacity-0 group-hover:opacity-100 transition-opacity bg-popover text-popover-foreground text-xs font-mono px-1.5 py-0.5 rounded shadow-sm pointer-events-none whitespace-nowrap z-10 border border-border">
                {item.liters > 0 ? formatLitres(item.liters) : "No fills"}
              </div>
            </div>
            <span className={`text-xs font-mono ${item.isPeak ? "font-bold text-primary" : "text-muted-foreground"}`}>{item.day}</span>
          </div>
        ))}
      </div>
      {empty ? <p className="text-center text-xs text-muted-foreground">No fills in the last 7 days.</p> : null}
    </div>
  );
}
