"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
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
import { apiGet, apiPost } from "@/lib/client/api";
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
  // STN-002: the closing dip in cm (with water and temperature), worked out through the strapping chart.
  const [dipCm, setDipCm] = React.useState("");
  const [waterCm, setWaterCm] = React.useState("");
  const [temperatureC, setTemperatureC] = React.useState("");
  const [cmEntry, setCmEntry] = React.useState<{ dipCm: number; waterCm: number | null; temperatureC: number | null } | null>(null);
  const [computing, setComputing] = React.useState(false);
  const preview = React.useMemo(() => previewDipCorrection(dip, closingLiters), [dip, closingLiters]);

  if (!DIP_CORRECTION_UI_ENABLED || !canCorrectDipping || !hasSession || !dip) return null;

  const num = (v: string) => (v.trim() === "" ? null : Number(v.replace(/,/g, "")));

  /** Typing litres by hand replaces a cm entry. */
  const setLitresByHand = (v: string) => {
    setClosingLiters(v);
    setCmEntry(null);
  };

  const workOutLitres = async () => {
    const cm = num(dipCm);
    const water = num(waterCm);
    const temp = num(temperatureC);
    if (cm == null || !Number.isFinite(cm) || cm < 0) return toast.error("Enter the product dip in cm.");
    if ((water != null && !Number.isFinite(water)) || (temp != null && !Number.isFinite(temp))) return toast.error("Enter water and temperature as numbers.");
    if (!dip.tankId) return toast.error("This tank can't be worked out in cm here; enter litres.");
    const qs = new URLSearchParams({ dipCm: String(cm) });
    if (water != null) qs.set("waterCm", String(water));
    if (temp != null) qs.set("temperatureC", String(temp));
    setComputing(true);
    const res = await apiGet<{ netLiters: number }>(`/api/tenant/stations/${stationId}/tanks/${dip.tankId}/strapping/compute?${qs}`);
    setComputing(false);
    if (res.error || !res.data) return toast.error(res.error?.message ?? "Could not work out the litres.");
    setClosingLiters(String(res.data.netLiters));
    setCmEntry({ dipCm: cm, waterCm: water, temperatureC: temp });
  };

  const handleCorrect = async () => {
    if (!preview) return;
    if (reason.trim().length < 3) {
      toast.error("Please enter a short reason (at least 3 characters).");
      return;
    }
    setSubmitting(true);
    try {
      const res = await apiPost(`/api/tenant/stations/${stationId}/dipping-sessions/${dip.sessionId}/correct`, {
        // STN-002: a cm entry is sent as cm; the server works it out through the chart again.
        ...(cmEntry
          ? {
              closingDipCm: cmEntry.dipCm,
              ...(cmEntry.waterCm != null ? { closingWaterCm: cmEntry.waterCm } : {}),
              ...(cmEntry.temperatureC != null ? { closingTemperatureC: cmEntry.temperatureC } : {}),
            }
          : { closingLiters: preview.left }),
        reason: reason.trim(),
      });
      if (res.error) {
        toast.error(res.error.message || "Could not correct this reading.");
        return;
      }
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
              onChange={(e) => setLitresByHand(e.target.value)}
              placeholder="e.g. 12500"
            />
          </div>
          {dip.tankId ? (
            <fieldset className="space-y-2 rounded-md border p-3">
              <legend className="px-1 text-xs text-muted-foreground">Or enter the dip in cm (strapping chart)</legend>
              <div className="grid grid-cols-3 gap-2">
                <div className="space-y-1">
                  <Label htmlFor="correct-dip-cm">Product, cm</Label>
                  <Input id="correct-dip-cm" inputMode="decimal" value={dipCm} onChange={(e) => { setDipCm(e.target.value); setCmEntry(null); }} />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="correct-water-cm">Water, cm</Label>
                  <Input id="correct-water-cm" inputMode="decimal" value={waterCm} onChange={(e) => { setWaterCm(e.target.value); setCmEntry(null); }} />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="correct-temp">Temp, °C</Label>
                  <Input id="correct-temp" inputMode="decimal" value={temperatureC} onChange={(e) => { setTemperatureC(e.target.value); setCmEntry(null); }} />
                </div>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs text-muted-foreground">{cmEntry ? `From ${cmEntry.dipCm} cm: ${Number(closingLiters).toLocaleString()} L (water removed).` : "Water is taken off the litres."}</span>
                <Button type="button" size="sm" variant="outline" disabled={computing || !dipCm.trim()} onClick={workOutLitres}>
                  {computing ? "Working out…" : "Work out litres"}
                </Button>
              </div>
            </fieldset>
          ) : null}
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
