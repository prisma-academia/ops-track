"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { apiPost } from "@/lib/client/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useConfirm } from "@/components/ds";

type Method = "CASH" | "PAYROLL_DEDUCTION";
const naira = (n: number) => `₦${n.toLocaleString("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/**
 * R2-2 (EXC-001): record money a staff member paid back against the cash
 * shortages charged to them. Cash goes into a station's cash (Dr 1000 /
 * Cr 1210); a payroll deduction is booked by the pay run.
 */
export function RecordRepayment({
  user,
  outstanding,
  stations,
  today,
}: {
  user: { id: string; name: string };
  outstanding: number;
  stations: { id: string; name: string }[];
  today: string;
}) {
  const router = useRouter();
  const [confirm, confirmDialog] = useConfirm();
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState(outstanding > 0 ? outstanding.toFixed(2) : "");
  const [paidOn, setPaidOn] = useState(today);
  const [method, setMethod] = useState<Method>("CASH");
  const [stationId, setStationId] = useState(stations.length === 1 ? stations[0].id : "");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const value = Number(amount.replace(/,/g, ""));
    if (!Number.isFinite(value) || value <= 0) return toast.error("Enter the amount repaid.");
    if (value > outstanding + 0.004) return toast.error(`${user.name} owes ${naira(outstanding)}; the repayment can't be more.`);
    if (method === "CASH" && !stationId) return toast.error("Choose the station whose cash took the money.");
    const ok = await confirm({
      title: `Record ${naira(value)} repaid by ${user.name}?`,
      description:
        method === "CASH"
          ? "This lowers what they owe and puts the cash in the station's cash in the books. It can't be undone here."
          : "This lowers what they owe. The pay run books the deduction. It can't be undone here.",
      confirmLabel: "Record repayment",
    });
    if (!ok) return;
    setBusy(true);
    const res = await apiPost<{ repayment: { outstanding: number } }>("/api/tenant/exceptions/staff-receivables/repayments", {
      userId: user.id,
      amount: value,
      paidOn,
      method,
      stationId: method === "CASH" ? stationId : stationId || null,
      note: note.trim() || null,
    });
    setBusy(false);
    if (res.error) return toast.error(res.error.message);
    toast.success(`Recorded. ${user.name} now owes ${naira(res.data?.repayment.outstanding ?? 0)}.`);
    setOpen(false);
    setNote("");
    router.refresh();
  }

  return (
    <>
      {confirmDialog}
      <Button type="button" size="sm" variant="outline" disabled={outstanding <= 0} onClick={() => setOpen(true)}>
        Record repayment
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Repayment: {user.name}</DialogTitle>
            <DialogDescription>Still owed for cash shortages: {naira(outstanding)}.</DialogDescription>
          </DialogHeader>
          <form onSubmit={submit} className="space-y-3">
            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1.5">
                <Label htmlFor="rp-amount">Amount (₦)</Label>
                <Input id="rp-amount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="rp-date">Paid on</Label>
                <Input id="rp-date" type="date" max={today} value={paidOn} onChange={(e) => setPaidOn(e.target.value)} />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="rp-method">How</Label>
              <select id="rp-method" value={method} onChange={(e) => setMethod(e.target.value as Method)} className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm">
                <option value="CASH">Cash handed in</option>
                <option value="PAYROLL_DEDUCTION">Deducted from pay</option>
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="rp-station">{method === "CASH" ? "Station that took the cash" : "Station (optional)"}</Label>
              <select id="rp-station" value={stationId} onChange={(e) => setStationId(e.target.value)} className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm">
                <option value="">Choose…</option>
                {stations.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="rp-note">Note (optional)</Label>
              <Textarea id="rp-note" rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. receipt number, or the pay month" />
            </div>
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={busy}>
                {busy ? "Saving…" : "Record repayment"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
