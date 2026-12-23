// Server component: the "Fuel Consumption Insights" card.
import { ArrowUpRight, Fuel, Receipt, Truck, type LucideIcon } from "lucide-react";

import { AppIcon } from "@/components/ui/app-icon";
import { grouped, nairaWhole, orderTotals, type FuelOrderLike } from "./client-dashboard-model";
import { WeeklyVolumeChart } from "./weekly-volume-chart";

function BreakdownTile({ icon, label, value }: { icon: LucideIcon; label: string; value: string }) {
  return (
    <div className="flex items-center gap-3 p-2.5 rounded-xl bg-muted/30 border border-border/40">
      <div className="flex size-8 items-center justify-center rounded-lg bg-primary/10 text-primary">
        <AppIcon icon={icon} size={16} strokeWidth={2} />
      </div>
      <div className="flex flex-col">
        <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">{label}</span>
        <span className="font-mono text-xs font-bold text-foreground">{value}</span>
      </div>
    </div>
  );
}

export function ClientInsightsCard({
  orders,
  stationCount,
  dailyMaxLiters,
}: {
  orders: FuelOrderLike[];
  stationCount: number;
  dailyMaxLiters: number | null;
}) {
  const totals = orderTotals(orders);
  return (
    <div className="lg:col-span-7 rounded-2xl border border-border bg-card p-5 sm:p-6 shadow-xs flex flex-col justify-between space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-border/50 pb-3">
        <div>
          <h2 className="text-base font-bold text-foreground">Fuel Consumption Insights</h2>
          <p className="text-xs text-muted-foreground">Weekly volume & fleet dispense trends</p>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-xs font-mono font-medium text-muted-foreground bg-muted/50 px-2.5 py-1 rounded-md border border-border/40">
            {stationCount} Permitted Stations
          </span>
        </div>
      </div>

      <div className="space-y-1">
        <div className="flex items-center gap-3">
          <span className="text-3xl sm:text-4xl font-extrabold font-mono text-foreground tracking-tight">{nairaWhole(totals.spend)}</span>
          <span className="flex items-center gap-0.5 text-xs font-mono font-semibold px-2 py-0.5 rounded-full bg-primary/15 text-primary border border-primary/25">
            <span>+10%</span>
            <AppIcon icon={ArrowUpRight} size={12} strokeWidth={2} />
          </span>
        </div>
        <p className="text-xs text-muted-foreground max-w-lg">
          Total volume consumed across your registered fleet vehicles. Active real-time telemetry from assigned station dispensers.
        </p>
      </div>

      <WeeklyVolumeChart orders={orders.map((o) => ({ liters: o.liters, createdAt: o.createdAt }))} />

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-3 border-t border-border/50">
        <BreakdownTile icon={Fuel} label="PMS Petrol" value={`${grouped(totals.pms)} Liters`} />
        <BreakdownTile icon={Truck} label="AGO Diesel" value={`${grouped(totals.ago)} Liters`} />
        <BreakdownTile icon={Receipt} label="Network Limit" value={dailyMaxLiters ? `${dailyMaxLiters} L / Day` : "Unlimited"} />
      </div>
    </div>
  );
}
