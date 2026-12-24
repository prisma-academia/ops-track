"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { apiPost } from "@/lib/client/api";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { formatMoney } from "@/lib/format";

export function DraftNowButton() {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  return (
    <Button variant="outline" size="sm" disabled={pending} onClick={async () => {
      setPending(true);
      const res = await apiPost<{ drafted: number }>("/api/tenant/clients/invoices/run", {});
      setPending(false);
      if (res.error) { toast.error(res.error.message); return; }
      toast.success(res.data?.drafted ? `${res.data.drafted} draft invoice(s) created` : "Nothing due yet");
      router.refresh();
    }}>
      {pending ? "Checking…" : "Draft due invoices now"}
    </Button>
  );
}

type ReasonAction = "cancel" | "write_off" | "credit_note";

const DIALOG: Record<ReasonAction, { title: string; body: string; confirm: string; working: string; reasonLabel: string }> = {
  cancel: {
    title: "Cancel this invoice?",
    body: "Use this to correct a mistake. The fills on it are freed and go on the next invoice; the client still owes for the fuel. To forgive money the client owes, raise a credit note instead.",
    confirm: "Cancel invoice", working: "Cancelling…", reasonLabel: "Why is it being cancelled?",
  },
  write_off: {
    title: "Write this invoice off?",
    body: "The unpaid balance is taken off the client's debt, so their credit limit frees up, and it is booked as a bad debt. This can't be undone.",
    confirm: "Write off", working: "Writing off…", reasonLabel: "Why is it being written off?",
  },
  credit_note: {
    title: "Raise a credit note",
    body: "Forgive part or all of what is still owed. The client's debt drops by this amount, its VAT share comes off your VAT output, and the invoice shows the credit note. This can't be undone.",
    confirm: "Raise credit note", working: "Raising…", reasonLabel: "Reason (shown on the client's ledger)",
  },
};

/** Q1/Q2: cancel (frees fills), write-off and credit notes each ask for a reason and say what happens. */
export function InvoiceActions({ id, status, isOwner, balance = 0 }: { id: string; status: string; isOwner: boolean; balance?: number }) {
  const router = useRouter();
  const [pending, setPending] = useState<string | null>(null);
  const [open, setOpen] = useState<ReasonAction | null>(null);
  const [reason, setReason] = useState("");
  const [amount, setAmount] = useState("");
  // R2-1: e-mail the credit note PDF to the client (on by default).
  const [emailClient, setEmailClient] = useState(true);

  function start(action: ReasonAction) {
    setReason("");
    setAmount(action === "credit_note" ? balance.toFixed(2) : "");
    setEmailClient(true);
    setOpen(action);
  }

  async function issue() {
    setPending("issue");
    const res = await apiPost(`/api/tenant/clients/invoices/${id}`, { action: "issue" });
    setPending(null);
    if (res.error) { toast.error(res.error.message); return; }
    router.refresh();
  }

  async function submit() {
    if (!open) return;
    const why = reason.trim();
    if (!why) { toast.error("A reason is required."); return; }
    let res;
    setPending(open);
    if (open === "credit_note") {
      const value = Number(amount);
      if (!Number.isFinite(value) || value <= 0) { setPending(null); toast.error("Enter an amount above zero."); return; }
      res = await apiPost<{ creditNote: { number: string; sentTo: string | null } }>(`/api/tenant/clients/invoices/${id}/credit-notes`, { amount: Math.round(value * 100) / 100, reason: why, emailClient });
      if (!res.error) toast.success(`Credit note ${res.data?.creditNote.number ?? ""} raised${res.data?.creditNote.sentTo ? `, sent to ${res.data.creditNote.sentTo}` : emailClient ? " (not e-mailed: the client has no e-mail address)" : ""}`);
    } else {
      res = await apiPost(`/api/tenant/clients/invoices/${id}`, { action: open, reason: why });
      if (!res.error) toast.success(open === "cancel" ? "Invoice cancelled; its fills go on the next invoice" : "Invoice written off");
    }
    setPending(null);
    if (res.error) { toast.error(res.error.message); return; }
    setOpen(null);
    router.refresh();
  }

  const d = open ? DIALOG[open] : null;
  return (
    <div className="flex flex-wrap gap-2 print:hidden">
      <Button variant="outline" size="sm" onClick={() => window.print()}>Print / save PDF</Button>
      {status === "DRAFT" ? <Button size="sm" disabled={!!pending} onClick={() => void issue()}>{pending === "issue" ? "Issuing…" : "Issue invoice"}</Button> : null}
      {["DRAFT", "ISSUED", "UNPAID"].includes(status) ? <Button variant="outline" size="sm" disabled={!!pending} onClick={() => start("cancel")}>Cancel</Button> : null}
      {isOwner && ["ISSUED", "UNPAID", "PART_PAID", "OVERDUE"].includes(status) && balance > 0 ? <Button variant="outline" size="sm" disabled={!!pending} onClick={() => start("credit_note")}>Credit note</Button> : null}
      {status === "OVERDUE" && isOwner ? <Button variant="outline" size="sm" disabled={!!pending} onClick={() => start("write_off")}>Write off</Button> : null}
      <Dialog open={open !== null} onOpenChange={(o) => { if (!o && !pending) setOpen(null); }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{d?.title}</DialogTitle>
            <DialogDescription>{d?.body}</DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-3">
            {open === "credit_note" ? (
              <div className="flex flex-col gap-1">
                <Label htmlFor="cn-amount">Amount (₦)</Label>
                <Input id="cn-amount" type="number" inputMode="decimal" min={0.01} step="0.01" max={balance} value={amount} onChange={(e) => setAmount(e.target.value)} />
                <p className="text-xs text-muted-foreground">At most {formatMoney(balance)}, the amount still owed.</p>
                <label className="mt-2 flex items-center gap-2 text-sm">
                  <Checkbox checked={emailClient} onCheckedChange={(v) => setEmailClient(v === true)} />
                  E-mail the credit note PDF to the client
                </label>
              </div>
            ) : open === "write_off" ? (
              <p className="text-sm">Amount to write off: <span className="font-medium tabular-nums">{formatMoney(balance)}</span></p>
            ) : null}
            <div className="flex flex-col gap-1">
              <Label htmlFor="inv-reason">{d?.reasonLabel}</Label>
              <Textarea id="inv-reason" value={reason} maxLength={500} rows={3} onChange={(e) => setReason(e.target.value)} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" disabled={!!pending} onClick={() => setOpen(null)}>Keep invoice</Button>
            <Button variant={open === "credit_note" ? "default" : "destructive"} disabled={!!pending || !reason.trim()} onClick={() => void submit()}>
              {pending && pending === open ? d?.working : d?.confirm}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
