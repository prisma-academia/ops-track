import type { ReactNode } from "react";
import { Droplets, FileText } from "lucide-react";
import { cn } from "@/lib/utils";
import { AssetTank } from "@/components/asset-tank";
import { TransportFeeBreakdown } from "@/components/fleet/transport-fee-breakdown";
import { DeliveryProgressChart } from "./delivery-progress-chart";
import { reconciliation, type TransportSummary, type TripRecord } from "./transport-summary";

type FeeBreakdownTransport = Parameters<typeof TransportFeeBreakdown>[0]["transport"];

function Tile({ dot, label, children }: { dot: string; label: string; children: ReactNode }) {
  return (
    <div className="flex items-start gap-2">
      <div className={cn("w-2.5 h-2.5 rounded-full mt-1", dot)} />
      <div>
        <p className="text-xs text-muted-foreground uppercase tracking-widest font-semibold mb-1">{label}</p>
        {children}
      </div>
    </div>
  );
}

/** Overview tab: where the load went, trip notes and the fee breakdown. Server-rendered. */
export function TransportOverviewTab({
  transport,
  summary,
  originToDepotFee,
}: {
  transport: TripRecord;
  summary: TransportSummary;
  originToDepotFee: number;
}) {
  const { carriedVolume, deliveredOutOfTruckVolume, remainingVolume, loggedLostVolume } = summary;
  const { variance, variancePercentage, distributedPercentage, slices } = reconciliation(summary);

  return (
    <>
      <div>
        <div className="flex items-center justify-between mb-4">
          <div>
            <h3 className="text-lg font-bold text-foreground flex items-center gap-2">
              <Droplets className="w-5 h-5 text-primary" />
              Volume Reconciliation
            </h3>
            <p className="text-sm text-muted-foreground mt-1">
              Track how the loaded volume was distributed and identify any shortages.
            </p>
          </div>
        </div>

        <div className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="p-6 rounded-2xl border bg-card shadow-sm flex flex-col justify-between">
              <div>
                <div className="flex justify-between items-center mb-4">
                  <span className="text-sm font-medium text-foreground">Delivery Progress</span>
                  <span className="text-sm font-bold text-primary">{Math.round(distributedPercentage)}%</span>
                </div>
                <DeliveryProgressChart slices={slices} />
              </div>

              <div className="grid grid-cols-2 gap-y-6 gap-x-4">
                <Tile dot="bg-slate-300 dark:bg-slate-700" label="Loaded Volume">
                  <p className="text-lg font-bold text-foreground leading-none">{carriedVolume.toLocaleString()} L</p>
                </Tile>
                <Tile dot="bg-primary" label="Delivered">
                  <p className="text-lg font-bold text-foreground leading-none">{deliveredOutOfTruckVolume.toLocaleString()} L</p>
                </Tile>
                <Tile dot="bg-amber-500" label="Remaining">
                  <div className="flex flex-col gap-1">
                    <p className="text-lg font-bold text-foreground leading-none">{remainingVolume.toLocaleString()} L</p>
                    {loggedLostVolume > 0 && (
                      <span className="text-xs text-destructive leading-none font-medium mt-0.5">
                        {loggedLostVolume.toLocaleString()} L logged as lost
                      </span>
                    )}
                  </div>
                </Tile>
                <Tile dot={variance > 0 ? "bg-destructive" : "bg-emerald-500"} label="Shortage (Variance)">
                  <div className="flex items-end gap-1.5">
                    <p className={cn("text-lg font-bold leading-none", variance > 0 ? "text-destructive" : "text-emerald-600 dark:text-emerald-500")}>
                      {variance.toLocaleString()} L
                    </p>
                    {variance > 0 && (
                      <span className="text-xs font-medium text-destructive leading-none mb-0.5">({variancePercentage.toFixed(2)}%)</span>
                    )}
                  </div>
                </Tile>
              </div>
            </div>

            <div>
              <AssetTank
                layout="fleet"
                currentLitres={remainingVolume}
                maxCapacity={carriedVolume}
                label="Remaining in Transport"
                type={transport.productType === "LPG" ? "gas" : "fuel"}
              />
            </div>
          </div>
        </div>
      </div>

      {transport.comment ? (
        <div className="p-5 rounded-2xl border bg-muted/30">
          <div className="flex items-center gap-2 mb-2">
            <FileText className="w-4 h-4 text-muted-foreground" />
            <p className="text-xs text-muted-foreground uppercase tracking-widest font-semibold">Trip Notes</p>
          </div>
          <p className="text-sm text-foreground/90 leading-relaxed">{transport.comment}</p>
        </div>
      ) : null}

      <TransportFeeBreakdown transport={transport as unknown as FeeBreakdownTransport} originToDepotFee={originToDepotFee} />
    </>
  );
}
