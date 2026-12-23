"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { AlertTriangle, Check, CheckCircle2, Clock, Scale, XCircle } from "lucide-react";
import { apiPatch } from "@/lib/client/api";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import SpinnerEllipsis from "@/components/spinner-ellipsis";
import type { FinalizeView } from "./transport-checks";
import { useConfirm } from "@/components/ds";

/** The header's Finalize button (its colour warns about pending drops or shortage) and the readiness dialog. */
export function FinalizeTransportButton({ transportId, view }: { transportId: string; view: FinalizeView }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [isFinalizing, setIsFinalizing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirm, confirmDialog] = useConfirm();

  const openDialog = () => {
    setError(null);
    setOpen(true);
  };

  const handleFinalize = async () => {
    if (!view.canFinalizeNow) {
      setError("Resolve every readiness check before finalizing this transport.");
      return;
    }
    const closingAsLoss = view.isCompleteLoadLoss;
    if (!(await confirm({ title: closingAsLoss ? "Close as complete loss?" : "Finalize this transport?", description: view.confirmMessage, confirmLabel: closingAsLoss ? "Close as loss" : "Finalize", destructive: closingAsLoss }))) return;

    setIsFinalizing(true);
    setError(null);
    try {
      const res = await apiPatch(`/api/tenant/fleet/transports/${transportId}`, {
        status: closingAsLoss ? "LOSS" : "COMPLETED",
      });
      setIsFinalizing(false);
      if (res.error) {
        setError(res.error.message);
      } else {
        setOpen(false);
        toast.success(closingAsLoss ? "Transport closed as complete loss." : "Transport finalized successfully.");
        router.refresh();
      }
    } catch (err: unknown) {
      setIsFinalizing(false);
      setError(err instanceof Error ? err.message : "An unexpected error occurred while finalizing.");
    }
  };

  const trigger = view.isAwaitingReception ? (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button variant="outline" className="border-amber-500 text-amber-600 hover:bg-amber-50 hover:text-amber-700 dark:hover:bg-amber-950" onClick={openDialog}>
            <Clock className="h-4 w-4 mr-2" />
            Finalize Transport
          </Button>
        </TooltipTrigger>
        <TooltipContent>
          {view.pendingDeliveryCount} destination{view.pendingDeliveryCount > 1 ? "s" : ""} pending receive confirmation.
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  ) : view.hasActualShortage ? (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button variant="outline" className="border-rose-500 text-rose-600 hover:bg-rose-50 hover:text-rose-700 dark:hover:bg-rose-950" onClick={openDialog}>
            <AlertTriangle className="h-4 w-4 mr-2" />
            Finalize Transport
          </Button>
        </TooltipTrigger>
        <TooltipContent>
          {view.trueVariance.toLocaleString()} L shortage.{" "}
          {view.shortageParty === "SUPPLIER"
            ? "Deducted from the supplier amount."
            : view.shortageParty === "TRANSPORTER"
              ? "Deducted from the transporter."
              : "Set the supplier type before it can be deducted."}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  ) : (
    <Button onClick={openDialog}>
      <Check className="h-4 w-4 mr-2" />
      Finalize Transport
    </Button>
  );

  return (
    <>
      {trigger}
      {confirmDialog}
      <Dialog
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) setError(null);
        }}
      >
        <DialogContent className="sm:max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              {view.isCompleteLoadLoss ? (
                <AlertTriangle className="h-5 w-5 text-destructive" />
              ) : (
                <Scale className="h-5 w-5 text-primary" />
              )}
              {view.isCompleteLoadLoss ? "Close complete loss trip" : "Finalize transport"}
            </DialogTitle>
            <DialogDescription>
              Review the trip summary below. A shortage already recorded on a delivery stays with the party named
              here. Closing the trip does not move that charge.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-5 py-1">
            {view.isCompleteLoadLoss && (
              <div className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm">
                <p className="font-semibold text-destructive">Complete load loss</p>
                <p className="text-muted-foreground mt-1">
                  {view.loggedLostVolume.toLocaleString()} L logged as lost
                  {view.primaryLossLabel ? ` (${view.primaryLossLabel})` : ""}. Closing will mark the trip
                  as <span className="font-medium text-foreground">LOSS</span>, not completed delivery.
                </p>
                <p className="font-mono text-sm font-semibold text-destructive mt-2">
                  Impact: ₦{view.completeLossFinancialTotal.toLocaleString()}
                </p>
              </div>
            )}

            <TooltipProvider delayDuration={200}>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {view.statCards.map((stat) => (
                  <Tooltip key={stat.key}>
                    <TooltipTrigger asChild>
                      <div className="relative flex flex-col justify-between p-3.5 rounded-xl border text-left transition-all duration-200 cursor-default select-none border-border/60 bg-muted/20">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-medium text-muted-foreground">{stat.title}</span>
                          <span className={cn("w-2.5 h-2.5 rounded-full shrink-0", stat.dotColor)} />
                        </div>
                        <div className="mt-2 text-base font-bold text-foreground tracking-tight font-mono">{stat.value}</div>
                        {stat.subtitle ? (
                          <p className="text-xs text-muted-foreground mt-1.5 leading-snug">{stat.subtitle}</p>
                        ) : null}
                      </div>
                    </TooltipTrigger>
                    <TooltipContent className="font-mono text-sm tracking-tight px-3 py-1.5">{stat.tooltip}</TooltipContent>
                  </Tooltip>
                ))}
              </div>
            </TooltipProvider>

            <div className="rounded-xl border bg-muted/20 p-4 space-y-3">
              <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Readiness checks</p>
              <ul className="space-y-2.5">
                {view.checks.map((check) => (
                  <li key={check.id} className="flex gap-3 items-start">
                    {check.pass ? (
                      <CheckCircle2 aria-label="Passed" className="size-4 text-emerald-600 shrink-0 mt-0.5" />
                    ) : (
                      <XCircle aria-label="Not yet" className="size-4 text-amber-600 shrink-0 mt-0.5" />
                    )}
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-foreground">{check.label}</p>
                      <p className="text-xs text-muted-foreground leading-relaxed">{check.detail}</p>
                    </div>
                  </li>
                ))}
              </ul>
            </div>

            <div className="rounded-xl border border-dashed px-4 py-3 text-xs text-muted-foreground leading-relaxed">
              {view.shortageChargeText ? (
                <p>
                  <span className="font-semibold text-foreground">Shortage: </span>
                  {view.shortageChargeText}
                </p>
              ) : (
                <p>
                  <span className="font-semibold text-foreground">Driver transport fee: </span>
                  ₦{view.driverTransportFee.toLocaleString()}
                  {view.totalDeduction > 0
                    ? ` · ₦${view.totalDeduction.toLocaleString()} already deducted · net ₦${view.netTransportFeePaid.toLocaleString()}`
                    : ""}
                </p>
              )}
            </div>

            {error && (
              <p className="text-sm text-destructive font-medium rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2">
                {error}
              </p>
            )}
          </div>

          <DialogFooter className="gap-2 sm:gap-0">
            <Button variant="outline" onClick={() => setOpen(false)} disabled={isFinalizing}>
              Cancel
            </Button>
            <Button
              onClick={handleFinalize}
              disabled={!view.canFinalizeNow || isFinalizing}
              className={cn(view.isCompleteLoadLoss && "bg-destructive text-destructive-foreground hover:bg-destructive/90")}
            >
              {isFinalizing ? <SpinnerEllipsis /> : view.isCompleteLoadLoss ? "Close as loss" : "Complete transport"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
