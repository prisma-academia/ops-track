"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { apiPost } from "@/lib/client/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { StatusBadge, useConfirm } from "@/components/ds";

type Kind = "NOTE" | "CALL" | "VISIT" | "PROMISE";
export type LogNote = {
  id: string; kind: Kind; body: string; invoiceNumber: string | null; promisedAmount: number | null; promisedFor: string | null;
  promiseStatus: "OPEN" | "KEPT" | "BROKEN" | "CANCELLED" | null; paidSincePromise: number | null; createdAt: string; by: string; closedBy: string | null;
};

const KIND_LABEL: Record<Kind, string> = { NOTE: "Note", CALL: "Call", VISIT: "Visit", PROMISE: "Promise to pay" };
const PROMISE_LABEL = { OPEN: "Promise open", KEPT: "Promise kept", BROKEN: "Promise broken", CANCELLED: "Promise withdrawn" } as const;
const PROMISE_TONE = { OPEN: "info", KEPT: "success", BROKEN: "danger", CANCELLED: "neutral" } as const;
const naira = (n: number) => `₦${n.toLocaleString("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** FIN-003: the latest entries of a client's collections log on the worklist, with "Close" on an open promise. */
export function CollectionsLogList({ notes, canWrite }: { notes: LogNote[]; canWrite: boolean }) {
  const router = useRouter();
  const [confirm, confirmDialog] = useConfirm();
  const [busy, setBusy] = useState<string | null>(null);
  async function close(n: LogNote, status: "KEPT" | "BROKEN" | "CANCELLED") {
    const ok = await confirm({
      title: status === "KEPT" ? "Mark this promise as kept?" : status === "BROKEN" ? "Mark this promise as broken?" : "Withdraw this promise?",
      description: status === "CANCELLED" ? "Use this when the promise no longer applies (for example a new arrangement was agreed)." : "The daily check normally does this from the payments recorded. Closing it by hand is recorded with your name.",
      confirmLabel: status === "KEPT" ? "Mark kept" : status === "BROKEN" ? "Mark broken" : "Withdraw",
      destructive: status !== "KEPT",
    });
    if (!ok) return;
    setBusy(n.id);
    const res = await apiPost(`/api/tenant/finance/collections/notes/${n.id}/promise`, { status });
    setBusy(null);
    if (res.error) { toast.error(res.error.message); return; }
    router.refresh();
  }
  if (!notes.length) return null;
  return (
    <ul className="flex flex-col gap-1.5 border-b border-border px-4 py-2 text-sm">
      {confirmDialog}
      {notes.map((n) => (
        <li key={n.id} className="flex flex-wrap items-center gap-2">
          {n.promiseStatus ? <StatusBadge tone={PROMISE_TONE[n.promiseStatus]}>{PROMISE_LABEL[n.promiseStatus]}</StatusBadge> : <span className="text-xs font-medium text-muted-foreground">{KIND_LABEL[n.kind]}</span>}
          <span className="min-w-0 flex-1">
            {n.kind === "PROMISE" && n.promisedAmount !== null ? <strong className="tabular-nums">{naira(n.promisedAmount)} by {n.promisedFor}. </strong> : null}
            {n.body}
            {n.invoiceNumber ? <span className="text-muted-foreground"> ({n.invoiceNumber})</span> : null}
            <span className="text-xs text-muted-foreground"> · {n.by}, {n.createdAt.slice(0, 10)}{n.promiseStatus && n.promiseStatus !== "OPEN" && n.paidSincePromise !== null ? ` · paid ${naira(n.paidSincePromise)} since` : ""}</span>
          </span>
          {canWrite && n.promiseStatus === "OPEN" ? (
            <span className="flex gap-1">
              <Button type="button" size="sm" variant="ghost" disabled={busy === n.id} onClick={() => close(n, "KEPT")}>Kept</Button>
              <Button type="button" size="sm" variant="ghost" disabled={busy === n.id} onClick={() => close(n, "BROKEN")}>Broken</Button>
              <Button type="button" size="sm" variant="ghost" disabled={busy === n.id} onClick={() => close(n, "CANCELLED")}>Withdraw</Button>
            </span>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

/** FIN-003: log a call, visit, note or promise to pay for a client on the worklist. */
export function AddCollectionNote({ clientId, clientName, invoices, owed }: { clientId: string; clientName: string; invoices: { id: string; number: string }[]; owed: number }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<Kind>("CALL");
  const [body, setBody] = useState("");
  const [invoiceId, setInvoiceId] = useState("");
  const [amount, setAmount] = useState(String(owed));
  const [date, setDate] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const promised = Number(amount.replace(/,/g, ""));
    if (kind === "PROMISE" && (!Number.isFinite(promised) || promised <= 0)) return toast.error("Enter the amount promised.");
    if (kind === "PROMISE" && !date) return toast.error("Enter the date promised.");
    setBusy(true);
    const res = await apiPost<{ replacedPromises: number }>("/api/tenant/finance/collections/notes", {
      clientId, kind, body: body.trim(), invoiceId: invoiceId || null,
      promisedAmount: kind === "PROMISE" ? promised : null, promisedFor: kind === "PROMISE" ? date : null,
    });
    setBusy(false);
    if (res.error) return toast.error(res.error.message);
    toast.success(kind === "PROMISE" && res.data?.replacedPromises ? "Promise recorded; it replaces the earlier open promise." : "Added to the collections log.");
    setOpen(false);
    setBody(""); setDate(""); setInvoiceId("");
    router.refresh();
  }

  return (
    <>
      <Button type="button" size="sm" variant="outline" onClick={() => setOpen(true)}>Log contact</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Collections log: {clientName}</DialogTitle>
            <DialogDescription>Record a call, a visit or a note, or a promise to pay. An open promise is checked against payments every day.</DialogDescription>
          </DialogHeader>
          <form onSubmit={submit} className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="cn-kind">What happened</Label>
              <select id="cn-kind" value={kind} onChange={(e) => setKind(e.target.value as Kind)} className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm">
                {(Object.keys(KIND_LABEL) as Kind[]).map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
              </select>
            </div>
            {kind === "PROMISE" ? (
              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1.5">
                  <Label htmlFor="cn-amount">Amount (₦)</Label>
                  <Input id="cn-amount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="cn-date">By</Label>
                  <Input id="cn-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
                </div>
              </div>
            ) : null}
            {invoices.length ? (
              <div className="space-y-1.5">
                <Label htmlFor="cn-invoice">Invoice (optional)</Label>
                <select id="cn-invoice" value={invoiceId} onChange={(e) => setInvoiceId(e.target.value)} className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm">
                  <option value="">Whole account</option>
                  {invoices.map((i) => <option key={i.id} value={i.id}>{i.number}</option>)}
                </select>
              </div>
            ) : null}
            <div className="space-y-1.5">
              <Label htmlFor="cn-body">Note</Label>
              <textarea id="cn-body" required minLength={3} maxLength={2000} rows={3} value={body} onChange={(e) => setBody(e.target.value)} className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm" placeholder={kind === "PROMISE" ? "Who promised, and how they will pay" : "Who you spoke to and what was agreed"} />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={busy}>{busy ? "Saving…" : "Save"}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
