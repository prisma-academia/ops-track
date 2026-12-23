// Server component: on-hand stock and the tank grid. The add buttons are
// client islands that open dialogs owned by TankDialogsProvider.
import Link from "next/link";
import { Droplet, Fuel } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { AssetTank } from "@/components/asset-tank";
import { RemainingVolumeBadge } from "@/components/remaining-volume-badge";
import { formatHumanReadableDate } from "@/lib/utils";
import { tankEquipment, tankTotals } from "./station-details-model";
import { OpenTankDialogButton } from "./tank-dialogs-provider";
import type { StationDetail } from "./station-details-manager";

const TANK_STATUS: Record<string, { label: string; className: string }> = {
  ACTIVE: { label: "Active", className: "text-emerald-600 border-emerald-200 bg-emerald-50 dark:bg-emerald-950/30" },
  MAINTENANCE: { label: "Maintenance", className: "text-amber-600 border-amber-200 bg-amber-50 dark:bg-amber-950/30" },
  OFFLINE: { label: "Offline", className: "text-stone-600 border-stone-200 bg-stone-50 dark:bg-stone-900/30" },
  ISSUE: { label: "Issue", className: "text-rose-600 border-rose-200 bg-rose-50 dark:bg-rose-950/30" },
};

function TankStatusBadge({ status }: { status: string }) {
  const s = TANK_STATUS[status];
  if (!s) return null;
  return <Badge variant="outline" className={`${s.className} text-xs ml-2`}>{s.label}</Badge>;
}

export function StationTankOverview({ station }: { station: StationDetail }) {
  const totals = tankTotals(station.tanks);

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-stone-200 dark:border-stone-800 pb-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base font-bold text-foreground">Tank Overview</h2>
            <RemainingVolumeBadge volume={totals.volume} capacity={totals.capacity} byProduct={totals.byProduct} />
          </div>
          <p className="text-xs text-muted-foreground">On-hand stock across all tanks. Adequate is normal operating range, Low is a reorder, Critical is a run-out risk.</p>
        </div>
        <div className="flex items-center gap-2">
          <OpenTankDialogButton kind="add-tank" variant="toolbar" />
          <OpenTankDialogButton kind="add-pump" variant="toolbar" />
        </div>
      </div>

      {station.tanks.length === 0 ? (
        <div className="w-full flex flex-col items-center justify-center py-16 px-4 border border-dashed border-stone-200 dark:border-stone-800 rounded-2xl bg-stone-50/50 dark:bg-stone-900/10 text-center">
          <div className="size-12 rounded-full bg-primary/10 flex items-center justify-center text-primary mb-4">
            <Droplet size={24} />
          </div>
          <h3 className="text-base font-bold text-foreground mb-1">No Tanks Configured</h3>
          <p className="text-xs text-muted-foreground max-w-sm mb-6">Add storage tanks to start tracking fuel levels at this station.</p>
          <OpenTankDialogButton kind="add-tank" variant="empty" />
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {station.tanks.map((tank) => {
            const equipment = tankEquipment(tank.id, station.pumps);
            const lastClosing = tank.dippingSessions?.[0]?.closings?.[0];
            return (
              <div key={tank.id} className="flex items-stretch gap-2">
                <div className="relative group flex-1 min-w-0">
                  <Link href={`/admin/station/stations/${station.id}/tanks/${tank.id}`}>
                    <AssetTank
                      variant="compact"
                      currentLitres={Number(tank.currentLiters || 0)}
                      maxCapacity={Number(tank.capacity)}
                      label={tank.name}
                      type={tank.productType === "LPG" ? "gas" : "fuel"}
                      productLabel={tank.productType}
                      waterLevel={tank.waterLevel == null ? null : Number(tank.waterLevel)}
                      temperature={tank.temperature == null ? null : Number(tank.temperature)}
                      lastClosingDip={lastClosing ? Number(lastClosing.closingLiters) : null}
                      lastClosingAt={lastClosing ? formatHumanReadableDate(lastClosing.recordedAt) : null}
                      className="group-hover:border-primary/40 group-hover:shadow-md transition-all duration-200 pt-8 h-full"
                      rightSide={
                        <div className="flex flex-col justify-center gap-3 pr-1">
                          <div className="flex flex-col items-center gap-1" title={`${equipment.pumps} Pumps`}>
                            <div className="size-8 rounded-full bg-primary/10 flex items-center justify-center text-primary">
                              <Fuel size={16} />
                            </div>
                            <span className="text-xs font-bold font-mono text-foreground">{equipment.pumps}</span>
                          </div>
                          <div className="flex flex-col items-center gap-1" title={`${equipment.nozzles} Nozzles`}>
                            <div className="size-8 rounded-full bg-primary/10 flex items-center justify-center text-primary">
                              <Droplet size={16} />
                            </div>
                            <span className="text-xs font-bold font-mono text-foreground">{equipment.nozzles}</span>
                          </div>
                        </div>
                      }
                    />
                  </Link>
                  <div className="absolute top-3 left-3 right-3 flex items-center justify-between gap-1 pointer-events-none">
                    <Badge variant="outline" className="font-mono text-xs bg-background/80 backdrop-blur-sm pointer-events-auto">
                      {tank.productType}
                    </Badge>
                    <div className="flex items-center gap-1.5 pointer-events-auto">
                      <TankStatusBadge status={tank.status || "ACTIVE"} />
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
