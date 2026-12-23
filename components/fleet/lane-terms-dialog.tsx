"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { apiPatch } from "@/lib/client/api";

type Props = {
  laneId: string;
  label: string;
  standardTransitHours: number | null;
  freeHours: number | null;
  ratePerDay: number | null;
  defaultFreeHours: number;
};

const num = (s: string) => (s.trim() === "" ? null : Number(s));

/** FLT-009: set a lane's normal transit time and demurrage terms. */
export function LaneTermsDialog(p: Props) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({
    standardTransitHours: p.standardTransitHours?.toString() ?? "",
    freeHours: p.freeHours?.toString() ?? "",
    ratePerDay: p.ratePerDay?.toString() ?? "",
  });

  const save = async () => {
    setBusy(true);
    const res = await apiPatch(`/api/tenant/fleet/lanes/${p.laneId}`, {
      standardTransitHours: num(form.standardTransitHours),
      demurrageFreeHours: num(form.freeHours),
      demurrageRatePerDay: num(form.ratePerDay),
    });
    setBusy(false);
    if (res.error) return void toast.error(res.error.message);
    toast.success("Lane terms saved.");
    setOpen(false);
    router.refresh();
  };

  return (
    <>
      <Button size="sm" variant="ghost" onClick={() => setOpen(true)}>Terms</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{p.label}</DialogTitle>
            <DialogDescription>Demurrage runs once a truck has waited at the destination longer than the free hours. Leave free hours empty to use {p.defaultFreeHours} hours.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-3">
            <div className="grid gap-1">
              <Label htmlFor="lt-std">Normal transit time (hours)</Label>
              <Input id="lt-std" inputMode="decimal" value={form.standardTransitHours} onChange={(e) => setForm({ ...form, standardTransitHours: e.target.value })} />
            </div>
            <div className="grid gap-1">
              <Label htmlFor="lt-free">Free waiting time at the destination (hours)</Label>
              <Input id="lt-free" inputMode="decimal" value={form.freeHours} onChange={(e) => setForm({ ...form, freeHours: e.target.value })} />
            </div>
            <div className="grid gap-1">
              <Label htmlFor="lt-rate">Demurrage per day after that (₦)</Label>
              <Input id="lt-rate" inputMode="decimal" value={form.ratePerDay} onChange={(e) => setForm({ ...form, ratePerDay: e.target.value })} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)} disabled={busy}>Cancel</Button>
            <Button onClick={save} disabled={busy}>{busy ? "Saving…" : "Save terms"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
