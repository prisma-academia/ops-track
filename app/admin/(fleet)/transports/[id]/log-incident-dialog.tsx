"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { AlertTriangle, Droplet } from "lucide-react";
import { apiPatch } from "@/lib/client/api";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { FormattedNumberInput } from "@/components/ui/formatted-number-input";
import SpinnerEllipsis from "@/components/spinner-ellipsis";
import { PRODUCT_LOSS_TYPES, getProductLossType, isNotesRequiredForLossType } from "@/lib/fleet/loss-types";
import { incidentCompletesLoad, incidentError } from "./transport-checks";

export type IncidentLimits = {
  remainingVolume: number;
  carriedVolume: number;
  maxLosableVolume: number;
  ratePerLiter: number;
  distributedVolume: number;
  loggedLostVolume: number;
  effectiveLoadedVolume: number;
};

/** "Log Incident or Loss" on the Loss Logs tab, with its form. */
export function LogIncidentButton({ transportId, limits }: { transportId: string; limits: IncidentLimits }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lossType, setLossType] = useState("ACCIDENT");
  const [lostQuantity, setLostQuantity] = useState("");
  const [expensesIncurred, setExpensesIncurred] = useState("");
  const [lossComment, setLossComment] = useState("");

  const selectedLossType = getProductLossType(lossType);
  const incidentQuantity = Number(lostQuantity || 0);
  const incidentExpenses = Number(expensesIncurred || 0);
  const exceedsRemaining = incidentQuantity > limits.remainingVolume + 0.001;
  const volumeDeduction = incidentQuantity * limits.ratePerLiter;

  const handleLogIncident = async () => {
    setIsSubmitting(true);
    setError(null);
    const problem = incidentError(
      { lossType, lostQuantity, expensesIncurred, comment: lossComment },
      limits,
      { isKnownType: Boolean(selectedLossType), notesRequired: isNotesRequiredForLossType(lossType) }
    );
    if (problem) {
      setError(problem);
      setIsSubmitting(false);
      return;
    }

    const willCompleteLoadLoss = incidentCompletesLoad(incidentQuantity, limits);
    const res = await apiPatch(`/api/tenant/fleet/transports/${transportId}`, {
      lossLog: {
        lossType,
        lostQuantity: incidentQuantity,
        expensesIncurred: incidentExpenses,
        comment: lossComment.trim() || undefined,
      },
      addMaintenanceCost: incidentExpenses,
      ...(willCompleteLoadLoss ? { status: "LOSS" } : {}),
    });
    setIsSubmitting(false);

    if (res.error) {
      setError(res.error.message);
      return;
    }
    setOpen(false);
    setLossType("ACCIDENT");
    setLostQuantity("");
    setExpensesIncurred("");
    setLossComment("");
    toast.success(willCompleteLoadLoss ? "Complete load loss recorded. Trip marked as Complete Loss." : "Product loss incident logged.");
    router.refresh();
  };

  return (
    <>
      <Button variant="destructive" onClick={() => { setError(null); setOpen(true); }}>
        <AlertTriangle className="h-4 w-4 mr-2" />
        Log Incident or Loss
      </Button>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (next) setError(null);
        }}
      >
        <DialogContent className="sm:max-w-[600px] max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="text-destructive flex items-center gap-2">
              <AlertTriangle className="h-5 w-5" />
              Log Product Loss
            </DialogTitle>
            <DialogDescription>
              Record product lost on this trip. Lost litres are deducted from remaining volume and from transporter earnings at ₦{limits.ratePerLiter.toLocaleString()}/L. Truck repairs belong in Payments & Expenses.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <div className="space-y-2">
              <Label>What happened</Label>
              <Select value={lossType} onValueChange={setLossType}>
                <SelectTrigger className="w-full">
                  <SelectValue>{selectedLossType?.label ?? "Select what happened"}</SelectValue>
                </SelectTrigger>
                <SelectContent position="popper">
                  {PRODUCT_LOSS_TYPES.filter((type) => type.value === "ACCIDENT").map((type) => (
                    <SelectItem key={type.value} value={type.value} textValue={type.label}>
                      {type.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label>Lost quantity (L)*</Label>
                <FormattedNumberInput min="0" value={lostQuantity} onChange={(e) => setLostQuantity(e.target.value)} placeholder="0" prefixIcon={<Droplet className="w-4 h-4 text-muted-foreground" />} />
                <p className="text-xs text-muted-foreground">
                  Remaining on truck: {limits.remainingVolume.toLocaleString()} L of {limits.carriedVolume.toLocaleString()} L loaded
                </p>
                {exceedsRemaining && incidentQuantity <= limits.maxLosableVolume && (
                  <p className="text-xs text-amber-600 dark:text-amber-500">
                    This is more than the remaining {limits.remainingVolume.toLocaleString()} L on the truck. Continue only if deliveries were recorded before this incident.
                  </p>
                )}
              </div>
              <div className="space-y-2">
                <Label>Incident expenses (₦)</Label>
                <FormattedNumberInput min="0" value={expensesIncurred} onChange={(e) => setExpensesIncurred(e.target.value)} placeholder="0" prefixText="₦" />
                <p className="text-xs text-muted-foreground">Costs tied to this product loss, not vehicle repairs.</p>
              </div>
            </div>

            <div className="space-y-2">
              <Label>Notes{selectedLossType?.notesRequired ? "*" : ""}</Label>
              <Textarea
                value={lossComment}
                onChange={(e) => setLossComment(e.target.value)}
                placeholder="Describe what happened — cause, where, and what happened to the product…"
              />
            </div>

            {incidentQuantity > 0 && (
              <div className="rounded-md border bg-muted/30 p-3 text-xs text-muted-foreground space-y-1">
                <p className="font-medium text-foreground">Impact on this trip</p>
                <p>Product deducted: {incidentQuantity.toLocaleString()} L</p>
                <p>Transporter volume deduction: ₦{volumeDeduction.toLocaleString()}</p>
                {incidentExpenses > 0 && <p>Incident expenses deducted: ₦{incidentExpenses.toLocaleString()}</p>}
              </div>
            )}

            {error && <p className="text-sm text-destructive">{error}</p>}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button onClick={handleLogIncident} disabled={isSubmitting} variant="destructive">
              {isSubmitting ? <SpinnerEllipsis /> : "Submit Incident"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
