"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { apiPost } from "@/lib/client/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

const METHODS = [
  { value: "TRANSFER", label: "Bank transfer" },
  { value: "CASH", label: "Cash" },
  { value: "POS", label: "POS" },
  { value: "CHEQUE", label: "Cheque" },
] as const;

/** D-06: staff record money a client paid the station (the portal takes no online payments). */
export function RecordPayment({ clientId, billingModel }: { clientId: string; billingModel: string }) {
  const router = useRouter();
  const prepaid = billingModel === "PREPAID";
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState<(typeof METHODS)[number]["value"]>("TRANSFER");
  const [reference, setReference] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const naira = Number(amount.replace(/,/g, ""));
    if (!Number.isFinite(naira) || naira <= 0) return toast.error("Enter the amount the client paid.");
    setBusy(true);
    const res = await apiPost(`/api/tenant/clients/${clientId}/payments`, {
      amount: naira,
      purpose: prepaid ? "DEPOSIT" : "DEBT_SETTLEMENT",
      method,
      reference: reference.trim() || undefined,
      note: note.trim() || undefined,
    });
    setBusy(false);
    if (res.error) return toast.error(res.error.message);
    toast.success("Payment recorded.");
    setOpen(false);
    setAmount(""); setReference(""); setNote("");
    router.refresh();
  }

  return (
    <>
      <div className="flex justify-end">
        <Button size="sm" onClick={() => setOpen(true)}>Record payment</Button>
      </div>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Record a payment</DialogTitle>
            <DialogDescription>
              {prepaid ? "Adds to the client's deposit." : "Pays off the oldest open invoices first, then the balance."}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={submit} className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="pay-amount">Amount (₦)</Label>
              <Input id="pay-amount" inputMode="decimal" required value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="50,000" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="pay-method">How it was paid</Label>
              <select
                id="pay-method"
                value={method}
                onChange={(e) => setMethod(e.target.value as typeof method)}
                className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
              >
                {METHODS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="pay-ref">Reference (optional)</Label>
              <Input id="pay-ref" value={reference} onChange={(e) => setReference(e.target.value)} placeholder="Transfer or receipt number" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="pay-note">Note (optional)</Label>
              <Input id="pay-note" value={note} onChange={(e) => setNote(e.target.value)} />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={busy}>{busy ? "Recording…" : "Record payment"}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
