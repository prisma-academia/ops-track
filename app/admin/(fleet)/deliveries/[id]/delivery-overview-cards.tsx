import type { ReactNode } from "react";
import { Truck } from "lucide-react";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import type { FleetPnlTableRow } from "@/app/admin/(fleet)/fleet-pnl-report/fleet-pnl-columns";
import { fmtMoneyLocal, fmtQty, fmtQtyLocal, type DeliverySummary } from "./delivery-summary";

const TINT = {
  slate: "bg-slate-500/5 border border-slate-500/10",
  amber: "bg-amber-500/5 border border-amber-500/10",
  indigo: "bg-indigo-500/5 border border-indigo-500/10",
  emerald: "bg-emerald-500/5 border border-emerald-500/10",
  rose: "bg-rose-500/5 border border-rose-500/10",
};

/** One labelled figure in a breakdown card. */
function Line({ tint, label, hint, value, valueClass = "text-foreground" }: { tint: string; label: string; hint: ReactNode; value: ReactNode; valueClass?: string }) {
  return (
    <div className={cn("p-3.5 rounded-lg flex items-center justify-between", tint)}>
      <div>
        <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">{label}</p>
        <p className="text-xs text-muted-foreground/70 mt-0.5">{hint}</p>
      </div>
      <p className={cn("text-lg font-bold font-mono", valueClass)}>{value}</p>
    </div>
  );
}

function Panel({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Card className="shadow-xs border-border/40 bg-card flex flex-col justify-between p-0 overflow-hidden">
      <div className="p-4 border-b border-border/40 bg-muted/20">
        <h3 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">{title}</h3>
      </div>
      <CardContent className="p-4 flex-1 flex flex-col justify-between gap-3">{children}</CardContent>
    </Card>
  );
}

function CostBreakdown({ pnl, s }: { pnl: FleetPnlTableRow; s: DeliverySummary }) {
  const u = s.volumeUnit;
  return (
    <Panel title="Cost Breakdown">
      <Line
        tint={TINT.slate}
        label="Purchase Cost"
        hint={<>{fmtQty(pnl.totalAmountSoldQty ?? pnl.litersReceived ?? pnl.litersOrdered)} {u} @ {fmtMoneyLocal(pnl.purchasePricePerLitre ?? 0)}/{u}</>}
        value={fmtMoneyLocal(pnl.purchaseCost ?? 0)}
      />
      <Line tint={TINT.amber} label="Loading Cost" hint={`${fmtMoneyLocal(pnl.loadingCostPerLitre ?? 0)}/${u}`} value={fmtMoneyLocal(pnl.loadingCost ?? 0)} />
      <Line
        tint={TINT.slate}
        label={`${s.depotName} → ${s.primaryDestination}`}
        hint={`${fmtMoneyLocal(s.depotToPrimaryRate)}/${u}`}
        value={fmtMoneyLocal(pnl.depotToPrimaryCost ?? 0)}
      />
      <Line
        tint={TINT.slate}
        label="Delivery Transport"
        hint={s.deliveryTransportRate != null ? `${fmtMoneyLocal(s.deliveryTransportRate)}/${u}` : "Primary to destination"}
        value={fmtMoneyLocal(pnl.deliveryTransportCost ?? 0)}
      />
      <Line tint={TINT.slate} label="Fleet Expenses" hint="Allocated trip maintenance" value={fmtMoneyLocal(pnl.totalFleetExpenses)} />
      <Line tint={TINT.indigo} label="Total Cost" hint="Allocated to this delivery" value={fmtMoneyLocal(pnl.totalCost)} />
    </Panel>
  );
}

function PaymentOverview({ pnl, s, transportCostBorneBy, showLogistics }: { pnl: FleetPnlTableRow | null; s: DeliverySummary; transportCostBorneBy?: string | null; showLogistics: boolean }) {
  const u = s.volumeUnit;
  const pending = s.litersReceived === null;
  return (
    <Panel title={pnl ? "Payment & Cost Overview" : "Payment & Delivery Overview"}>
      <Line
        tint={TINT.indigo}
        label="Expected Amount"
        hint={<>{fmtQtyLocal(s.litersReceived ?? s.litersDespatched)} {u} @ {fmtMoneyLocal(s.amountPerLiter)}/{u}</>}
        value={fmtMoneyLocal(s.totalExpected)}
        valueClass="text-indigo-600 dark:text-indigo-400"
      />
      <Line
        tint={TINT.slate}
        label="Received"
        hint="Volume confirmed"
        value={pending ? "Pending" : `${fmtQtyLocal(s.litersReceived)} ${u}`}
        valueClass={pending ? "text-amber-600 dark:text-amber-500" : "text-foreground"}
      />
      <Line
        tint={s.hasShortage ? TINT.rose : TINT.emerald}
        label="Variance"
        hint="Despatched − received"
        value={s.variance === null ? "—" : `${s.hasShortage ? "−" : ""}${fmtQtyLocal(Math.abs(s.variance))} ${u}`}
        valueClass={s.variance === null ? "text-muted-foreground" : s.hasShortage ? "text-rose-600 dark:text-rose-400" : "text-emerald-600 dark:text-emerald-400"}
      />
      <Line
        tint={TINT.emerald}
        label="Total Paid"
        hint="Amount received"
        value={fmtMoneyLocal(pnl ? pnl.amountPaid : s.paymentReceived)}
        valueClass="text-emerald-600 dark:text-emerald-400"
      />
      <Line
        tint={s.outstanding > 0 ? TINT.amber : TINT.emerald}
        label={pnl ? "Debt Remaining" : "Outstanding Balance"}
        hint="Unpaid remainder"
        value={fmtMoneyLocal(pnl ? pnl.debtRemaining : s.outstanding)}
        valueClass={s.outstanding > 0 ? "text-amber-600 dark:text-amber-500" : "text-emerald-600 dark:text-emerald-400"}
      />

      {showLogistics && (
        <div className="pt-2 border-t border-border/40 space-y-3">
          <p className="text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-2">
            <Truck className="size-3.5" />
            Transport Logistics
          </p>
          <div className="grid grid-cols-2 gap-3 text-sm">
            <div>
              <p className="text-xs text-muted-foreground uppercase tracking-wider">Transporter</p>
              <p className="font-medium text-foreground">{s.transporterName}</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground uppercase tracking-wider">Truck</p>
              <p className="font-medium text-foreground font-mono">{s.truckPlate}</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground uppercase tracking-wider">Driver</p>
              <p className="font-medium text-foreground">{s.driverName}</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground uppercase tracking-wider">Cost Borne By</p>
              <Badge variant={transportCostBorneBy === "COMPANY" ? "secondary" : "default"} className="mt-0.5 text-xs">
                {transportCostBorneBy || "—"}
              </Badge>
            </div>
          </div>
        </div>
      )}
    </Panel>
  );
}

function ShortageCard({ s, wide }: { s: DeliverySummary; wide: boolean }) {
  return (
    <div className={cn(wide && "lg:col-span-2")}>
      <Card className="shadow-xs border-border/40 bg-card p-4 space-y-4">
        <div className="grid grid-cols-3 gap-3 text-center sm:text-left items-center">
          <div className="space-y-1">
            <p className="text-xs text-muted-foreground uppercase font-semibold tracking-wider">Shortage</p>
            <p className="text-base font-bold font-mono text-rose-600 dark:text-rose-400">
              {fmtQtyLocal(s.variance)} <span className="text-xs font-normal text-muted-foreground">{s.volumeUnit}</span>
            </p>
          </div>
          <div className="space-y-1 border-x border-border/40 px-2 sm:px-4">
            <p className="text-xs text-muted-foreground uppercase font-semibold tracking-wider">Price / Litre</p>
            <p className="text-base font-bold font-mono text-foreground">{fmtMoneyLocal(s.amountPerLiter)}</p>
          </div>
          <div className="space-y-1 text-right">
            <p className="text-xs text-muted-foreground uppercase font-semibold tracking-wider">
              {s.shortageDeducted ? s.shortageChargeLabel : "Charge waived"}
            </p>
            <p className="text-base font-bold font-mono text-rose-600 dark:text-rose-400">{fmtMoneyLocal(s.totalDeductionAmount)}</p>
          </div>
        </div>
      </Card>
    </div>
  );
}

/** Cost breakdown (when the order has a P&L), payment overview and the shortage card. Server-rendered. */
export function DeliveryOverviewCards({
  pnl,
  summary,
  transportCostBorneBy,
  showLogistics,
}: {
  pnl: FleetPnlTableRow | null;
  summary: DeliverySummary;
  transportCostBorneBy?: string | null;
  showLogistics: boolean;
}) {
  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-stretch">
      {pnl ? <CostBreakdown pnl={pnl} s={summary} /> : null}
      <PaymentOverview pnl={pnl} s={summary} transportCostBorneBy={transportCostBorneBy} showLogistics={showLogistics} />
      {summary.hasShortage && <ShortageCard s={summary} wide={Boolean(pnl)} />}
    </div>
  );
}
