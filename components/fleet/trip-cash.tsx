"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useConfirm } from "@/components/ds/confirm-dialog";
import { Money } from "@/components/ds/figures";
import { apiDelete, apiPatch, apiPost } from "@/lib/client/api";
import { uploadThroughServer } from "@/lib/client-upload";

export type TripCashProps = {
  transportId: string;
  tripStatus: "IN_TRANSIT" | "COMPLETED" | "CANCELLED" | "LOSS";
  lines: { id: string; kind: "ADVANCE" | "EXPENSE"; category: string; amount: number; occurredAt: string; receiptRef: string | null; note: string | null; voidedAt: string | null; voidReason: string | null; source?: string }[];
  totals: { advanced: number; spent: number; balance: number; missingReceipts: number; lines: number };
  settlement: { id: string; advanced: number; spent: number; balance: number; missingReceipts: number; method: string; note: string | null; settledAt: string; status?: "PENDING_APPROVAL" | "SETTLED"; approvedAt?: string | null } | null;
  canSettle: boolean;
  /** Q12: balances above this (either way) need a second person; 0 = never. */
  approvalAmount?: number;
  canWrite: boolean;
};

const CATEGORIES = [
  ["DIESEL", "Diesel"],
  ["TOLLS", "Tolls"],
  ["FEEDING", "Feeding"],
  ["UNION_LEVY", "Union levy"],
  ["POLICE", "Police / checkpoints"],
  ["REPAIRS", "Repairs on the road"],
  ["PARKING", "Parking"],
  ["OTHER", "Other"],
] as const;
const CAT = Object.fromEntries(CATEGORIES) as Record<string, string>;
const METHODS = [
  ["CASH", "Cash handed over"],
  ["TRANSFER", "Bank transfer"],
  ["SALARY_DEDUCTION", "From / to the driver's pay"],
  ["WRITE_OFF", "Written off"],
] as const;
const METHOD = Object.fromEntries(METHODS) as Record<string, string>;
const when = (s: string) => new Date(s).toLocaleString("en-NG", { timeZone: "Africa/Lagos", dateStyle: "medium", timeStyle: "short" });

function BalanceText({ balance }: { balance: number }) {
  if (balance === 0) return <span>Nothing due either way</span>;
  return balance > 0 ? <span>The driver hands back <Money value={balance} /></span> : <span>The company owes the driver <Money value={-balance} /></span>;
}

/** FLT-010: advances to the driver, what they spent (with receipts), and the settlement. */
export function TripCash(p: TripCashProps) {
  const router = useRouter();
  const [confirm, confirmDialog] = useConfirm();
  const [adding, setAdding] = useState<"ADVANCE" | "EXPENSE" | null>(null);
  const [settling, setSettling] = useState(false);
  const [voiding, setVoiding] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ category: "DIESEL", amount: "", note: "", file: null as File | null });
  const [settle, setSettle] = useState({ method: "CASH", note: "", acceptMissing: false });
  const [reason, setReason] = useState("");
  const settled = !!p.settlement;
  const pending = p.settlement?.status === "PENDING_APPROVAL";
  const finished = p.tripStatus !== "IN_TRANSIT";
  const limit = p.approvalAmount ?? 0;
  const needsSecond = limit > 0 && Math.abs(p.totals.balance) > limit;

  const add = async () => {
    if (!adding) return;
    setBusy(true);
    let receiptRef: string | null = null;
    if (form.file) {
      const up = await uploadThroughServer("/api/tenant/upload/direct?kind=receipt", form.file);
      if (!up.ok) {
        setBusy(false);
        return void toast.error(up.message);
      }
      receiptRef = up.publicUrl || up.key;
    }
    const res = await apiPost(`/api/tenant/fleet/transports/${p.transportId}/cash`, { kind: adding, category: form.category, amount: Number(form.amount), note: form.note || null, receiptRef });
    setBusy(false);
    if (res.error) return void toast.error(res.error.message);
    toast.success(adding === "ADVANCE" ? "Advance recorded." : "Expense recorded.");
    setAdding(null);
    setForm({ category: "DIESEL", amount: "", note: "", file: null });
    router.refresh();
  };

  const doVoid = async () => {
    if (!voiding) return;
    setBusy(true);
    const res = await apiPatch(`/api/tenant/fleet/transports/${p.transportId}/cash/${voiding}`, { action: "void", reason });
    setBusy(false);
    if (res.error) return void toast.error(res.error.message);
    toast.success("Line voided.");
    setVoiding(null);
    setReason("");
    router.refresh();
  };

  const doSettle = async () => {
    setBusy(true);
    const res = await apiPost(`/api/tenant/fleet/transports/${p.transportId}/cash/settlement`, { method: settle.method, note: settle.note || null, acceptMissingReceipts: settle.acceptMissing });
    setBusy(false);
    if (res.error) return void toast.error(res.error.message);
    toast.success(needsSecond ? "Sent for approval: someone else must approve it." : "Driver cash settled.");
    setSettling(false);
    router.refresh();
  };

  const approve = async () => {
    if (!(await confirm({ title: "Approve the driver's cash settlement?", description: "It is final once approved and posts to the books.", confirmLabel: "Approve" }))) return;
    setBusy(true);
    const res = await apiPatch(`/api/tenant/fleet/transports/${p.transportId}/cash/settlement`, { action: "approve" });
    setBusy(false);
    if (res.error) return void toast.error(res.error.message);
    toast.success("Settlement approved.");
    router.refresh();
  };

  const reopen = async () => {
    if (!(await confirm({ title: pending ? "Send the settlement back?" : "Reopen the driver's cash?", description: pending ? "The settlement waiting for approval is withdrawn so lines can be corrected. It stays in the activity log." : "The settlement is undone so lines can be corrected. It stays in the activity log.", confirmLabel: pending ? "Send back" : "Reopen", destructive: true }))) return;
    const res = await apiDelete(`/api/tenant/fleet/transports/${p.transportId}/cash/settlement`);
    if (res.error) return void toast.error(res.error.message);
    toast.success("Settlement reopened.");
    router.refresh();
  };

  return (
    <Card>
      {confirmDialog}
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2 pb-2">
        <div>
          <CardTitle className="text-base">Driver cash</CardTitle>
          <CardDescription>
            Advanced <Money value={p.totals.advanced} /> · spent <Money value={p.totals.spent} /> · <BalanceText balance={p.totals.balance} />
          </CardDescription>
        </div>
        <div className="flex flex-wrap gap-2">
          {p.canWrite && !settled && p.tripStatus !== "CANCELLED" && <Button size="sm" variant="outline" onClick={() => setAdding("ADVANCE")}>Give advance</Button>}
          {p.canWrite && !settled && <Button size="sm" variant="outline" onClick={() => setAdding("EXPENSE")}>Add expense</Button>}
          {p.canSettle && !settled && finished && p.totals.lines > 0 && <Button size="sm" onClick={() => setSettling(true)}>Settle</Button>}
          {p.canSettle && pending && <Button size="sm" onClick={approve} disabled={busy}>Approve</Button>}
          {p.canSettle && settled && <Button size="sm" variant="ghost" onClick={reopen}>{pending ? "Send back" : "Reopen"}</Button>}
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        {p.settlement && (
          <div className="rounded-md border p-3 text-sm">
            {pending ? <Badge variant="outline" className="mr-1">Awaiting a second approver</Badge> : null}
            <span className="font-medium">{pending ? "Submitted" : "Settled"} {when(p.settlement.settledAt)}</span> · {METHOD[p.settlement.method] ?? p.settlement.method} · <BalanceText balance={p.settlement.balance} />
            {p.settlement.missingReceipts > 0 && <span className="text-muted-foreground"> · accepted {p.settlement.missingReceipts} without a receipt</span>}
            {p.settlement.note && <div className="text-muted-foreground">{p.settlement.note}</div>}
            {pending && <div className="text-xs text-muted-foreground">Above the <Money value={limit} /> limit: someone other than who settled it must approve. Nothing is posted to the books until then.</div>}
            {p.settlement.approvedAt && <div className="text-xs text-muted-foreground">Approved {when(p.settlement.approvedAt)}</div>}
          </div>
        )}
        {!settled && p.totals.missingReceipts > 0 && <p className="text-sm text-muted-foreground">{p.totals.missingReceipts} expense line{p.totals.missingReceipts === 1 ? "" : "s"} without a receipt.</p>}
        {p.lines.length === 0 ? (
          <p className="text-sm text-muted-foreground">No advances or expenses recorded for this trip.</p>
        ) : (
          <ul className="divide-y text-sm">
            {p.lines.map((l) => (
              <li key={l.id} className={`flex flex-wrap items-center justify-between gap-2 py-2 ${l.voidedAt ? "opacity-60" : ""}`}>
                <div>
                  <Badge variant={l.kind === "ADVANCE" ? "secondary" : "outline"}>{l.kind === "ADVANCE" ? "Advance" : "Expense"}</Badge>{" "}
                  <span className="font-medium">{CAT[l.category] ?? l.category}</span> <span className="text-muted-foreground">· {when(l.occurredAt)}</span>
                  {l.source === "DRIVER_LINK" && <> <Badge variant="outline">From the driver</Badge></>}
                  {l.note && <div className="text-muted-foreground">{l.note}</div>}
                  {l.voidedAt && <div className="text-muted-foreground">Voided: {l.voidReason}</div>}
                </div>
                <div className="flex items-center gap-2">
                  {l.kind === "EXPENSE" && (l.receiptRef ? <a className="underline-offset-2 hover:underline" href={l.receiptRef} target="_blank" rel="noreferrer">Receipt</a> : <span className="text-muted-foreground">No receipt</span>)}
                  <Money value={l.amount} className={l.voidedAt ? "line-through" : undefined} />
                  {p.canWrite && !settled && !l.voidedAt && <Button size="sm" variant="ghost" onClick={() => setVoiding(l.id)}>Void</Button>}
                </div>
              </li>
            ))}
          </ul>
        )}
      </CardContent>

      <Dialog open={adding !== null} onOpenChange={(o) => !o && setAdding(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{adding === "ADVANCE" ? "Give the driver an advance" : "Record what the driver spent"}</DialogTitle>
            <DialogDescription>{adding === "ADVANCE" ? "Cash handed to the driver for this trip." : "One line per receipt. Attach the receipt photo if you have it."}</DialogDescription>
          </DialogHeader>
          <div className="grid gap-3">
            <div className="grid gap-1">
              <Label>What for</Label>
              <Select value={form.category} onValueChange={(v) => setForm({ ...form, category: v })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{CATEGORIES.map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="grid gap-1">
              <Label htmlFor="tc-amount">Amount (₦)</Label>
              <Input id="tc-amount" inputMode="decimal" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} />
            </div>
            {adding === "EXPENSE" && (
              <div className="grid gap-1">
                <Label htmlFor="tc-file">Receipt</Label>
                <Input id="tc-file" type="file" accept="image/*,application/pdf" onChange={(e) => setForm({ ...form, file: e.target.files?.[0] ?? null })} />
              </div>
            )}
            <div className="grid gap-1">
              <Label htmlFor="tc-note">Note</Label>
              <Textarea id="tc-note" value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAdding(null)} disabled={busy}>Cancel</Button>
            <Button onClick={add} disabled={busy || !(Number(form.amount) > 0)}>{busy ? "Saving…" : "Save"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={voiding !== null} onOpenChange={(o) => !o && setVoiding(null)}>
        <DialogContent>
          <DialogHeader><DialogTitle>Void this line?</DialogTitle><DialogDescription>It stays on the trip, crossed out, with your reason.</DialogDescription></DialogHeader>
          <div className="grid gap-1">
            <Label htmlFor="tc-reason">Reason</Label>
            <Textarea id="tc-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setVoiding(null)} disabled={busy}>Cancel</Button>
            <Button variant="destructive" onClick={doVoid} disabled={busy || reason.trim().length < 3}>Void line</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={settling} onOpenChange={setSettling}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Settle the driver&apos;s cash</DialogTitle>
            <DialogDescription>Advanced <Money value={p.totals.advanced} />, spent <Money value={p.totals.spent} />. <BalanceText balance={p.totals.balance} />.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-3">
            <div className="grid gap-1">
              <Label>How it was cleared</Label>
              <Select value={settle.method} onValueChange={(v) => setSettle({ ...settle, method: v })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{METHODS.map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="grid gap-1">
              <Label htmlFor="tc-snote">Note{settle.method === "WRITE_OFF" ? " (why it is written off)" : ""}</Label>
              <Textarea id="tc-snote" value={settle.note} onChange={(e) => setSettle({ ...settle, note: e.target.value })} />
            </div>
            {p.totals.missingReceipts > 0 && (
              <label className="flex items-center gap-2 text-sm">
                <Checkbox checked={settle.acceptMissing} onCheckedChange={(v) => setSettle({ ...settle, acceptMissing: v === true })} />
                Accept {p.totals.missingReceipts} expense line{p.totals.missingReceipts === 1 ? "" : "s"} without a receipt
              </label>
            )}
            {needsSecond && <p className="text-sm text-muted-foreground">This is above the <Money value={limit} /> limit, so it waits for someone else to approve it.</p>}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setSettling(false)} disabled={busy}>Cancel</Button>
            <Button onClick={doSettle} disabled={busy || (p.totals.missingReceipts > 0 && !settle.acceptMissing) || (settle.method === "WRITE_OFF" && !settle.note.trim())}>{busy ? "Settling…" : needsSecond ? "Send for approval" : "Settle"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
