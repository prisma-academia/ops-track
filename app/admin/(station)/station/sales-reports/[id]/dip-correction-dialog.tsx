"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { apiPost } from "@/lib/client/api";
import { previewDipCorrection, type DippingAlert } from "./sales-report-model";

/** Set true to show the "Correct this reading" dialog on sales report details. */
const DIP_CORRECTION_UI_ENABLED = false;

export function DipCorrectionDialog({
  stationId,
  dip,
  hasSession,
  canCorrectDipping,
}: {
  stationId: string;
  dip: DippingAlert | null;
  hasSession: boolean;
  canCorrectDipping: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [closingLiters, setClosingLiters] = React.useState("");
  const [reason, setReason] = React.useState("");
  const [submitting, setSubmitting] = React.useState(false);
  const preview = React.useMemo(() => previewDipCorrection(dip, closingLiters), [dip, closingLiters]);

  if (!DIP_CORRECTION_UI_ENABLED || !canCorrectDipping || !hasSession || !dip) return null;

  const handleCorrect = async () => {
    if (!preview) return;
    if (reason.trim().length < 3) {
      toast.error("Please enter a short reason (at least 3 characters).");
      return;
    }
    setSubmitting(true);
    try {
      await apiPost(`/api/tenant/stations/${stationId}/dipping-sessions/${dip.sessionId}/correct`, {
        closingLiters: preview.left,
        reason: reason.trim(),
      });
      toast.success("Dipping reading corrected. Refreshing…");
      setOpen(false);
      router.refresh();
    } catch (err: unknown) {
      const message =
        err && typeof err === "object" && "message" in err
          ? String((err as { message: string }).message)
          : "Could not correct this reading.";
      toast.error(message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Correct dipping reading</DialogTitle>
          <DialogDescription>
            {`We will set opening back to ${dip.expectedOpening.toLocaleString()} L (${dip.tankName}). Enter what is really left in the tank.`}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3 py-2">
          <div>
            <Label htmlFor="correct-closing">Litres left in tank</Label>
            <input
              id="correct-closing"
              className="mt-1 flex h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
              inputMode="decimal"
              value={closingLiters}
              onChange={(e) => setClosingLiters(e.target.value)}
              placeholder="e.g. 12500"
            />
          </div>
          <div>
            <Label htmlFor="correct-reason">Reason</Label>
            <Textarea
              id="correct-reason"
              className="mt-1"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. Mistyped opening dip on mobile"
              rows={3}
            />
          </div>
          {preview && (
            <p className="text-sm text-muted-foreground">
              Sale will be {preview.newSold.toLocaleString()} L. Payments already recorded stay on file; we will
              flag the sale for review if amounts no longer match.
            </p>
          )}
        </div>
        <div className="flex justify-end gap-2">
          <DialogClose asChild>
            <Button type="button" variant="outline">Cancel</Button>
          </DialogClose>
          <Button type="button" disabled={submitting || !preview} onClick={handleCorrect}>
            {submitting ? "Saving…" : "Confirm correction"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
