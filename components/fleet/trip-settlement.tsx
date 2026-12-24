"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useConfirm } from "@/components/ds/confirm-dialog";
import { apiPatch, apiPost } from "@/lib/client/api";

type Line = { kind: string; label: string; amount: number; litres?: number; basis?: string };
export type SettlementView = {
  id: string;
  status: "COMPUTED" | "APPROVED" | "DISPUTED";
  feeGross: number;
  deductionsTotal: number;
  feeNet: number;
  lines: { gross: Line[]; deductions: Line[] };
  computedAt: string;
  approvedAt: string | null;
  disputeReason: string | null;
  paid: number;
};

const naira = (n: number) => `${n < 0 ? "−" : ""}₦${Math.abs(n).toLocaleString("en-NG", { maximumFractionDigits: 2 })}`;
const STATUS = { COMPUTED: "Awaiting approval", APPROVED: "Approved", DISPUTED: "Disputed" } as const;

/** Q20: a dispute raised after approval. */
export type ApprovedDisputeView = { id: string; reason: string; raisedAt: string; byTransporter: boolean; status: "OPEN" | "ACCEPTED" | "REJECTED"; decidedAt: string | null; decisionNote: string | null; adjustment: number | null };
const DISPUTE_STATUS = { OPEN: "Open", ACCEPTED: "Accepted", REJECTED: "Rejected" } as const;
const day = (s: string) => new Date(s).toLocaleDateString("en-NG", { timeZone: "Africa/Lagos", dateStyle: "medium" });

/** Q20: disputes on an approved settlement; staff accept one as an adjustment on the next statement, or reject it. */
function ApprovedDisputes({ settlementId, disputes, canDecide }: { settlementId: string; disputes: ApprovedDisputeView[]; canDecide: boolean }) {
  const router = useRouter();
  const [confirm, confirmDialog] = useConfirm();
  const [busy, setBusy] = useState(false);
  const [deciding, setDeciding] = useState<{ id: string; decision: "accept" | "reject" } | null>(null);
  const [form, setForm] = useState({ direction: "up" as "up" | "down", amount: "", note: "" });
  const [raising, setRaising] = useState(false);
  const [reason, setReason] = useState("");
  const open = disputes.some((d) => d.status === "OPEN");

  const decide = async () => {
    if (!deciding) return;
    const amount = Number(form.amount);
    const signed = form.direction === "up" ? amount : -amount;
    const ok = await confirm(
      deciding.decision === "accept"
        ? { title: "Accept the dispute?", description: `${naira(signed)} goes on the transporter's next statement as an adjustment and is posted to the books. This can't be undone.`, confirmLabel: "Accept" }
        : { title: "Reject the dispute?", description: "The transporter sees your note. Nothing changes on the statement.", confirmLabel: "Reject", destructive: true },
    );
    if (!ok) return;
    setBusy(true);
    const res = await apiPatch(`/api/tenant/fleet/settlement-disputes/${deciding.id}`, deciding.decision === "accept" ? { decision: "accept", amount: signed, note: form.note } : { decision: "reject", note: form.note });
    setBusy(false);
    if (res.error) return void toast.error(res.error.message);
    toast.success(deciding.decision === "accept" ? "Adjustment added to the next statement." : "Dispute rejected.");
    setDeciding(null);
    setForm({ direction: "up", amount: "", note: "" });
    router.refresh();
  };

  const raise = async () => {
    setBusy(true);
    const res = await apiPost(`/api/tenant/fleet/settlements/${settlementId}/disputes`, { reason });
    setBusy(false);
    if (res.error) return void toast.error(res.error.message);
    toast.success("Dispute recorded.");
    setRaising(false);
    setReason("");
    router.refresh();
  };

  const validAccept = Number(form.amount) > 0 && form.note.trim().length >= 3;
  return (
    <div className="space-y-2 border-t pt-3">
      {confirmDialog}
      <div className="flex items-center justify-between gap-2">
        <p className="font-medium">Disputes after approval</p>
        {canDecide && !open && !raising && <Button size="sm" variant="ghost" onClick={() => setRaising(true)}>Record a dispute</Button>}
      </div>
      {disputes.length === 0 && !raising && <p className="text-muted-foreground">None. The transporter can dispute an approved settlement from their portal; an accepted dispute becomes an adjustment on their next statement.</p>}
      {raising && (
        <div className="space-y-2">
          <Textarea rows={2} placeholder="What the transporter disputes" value={reason} onChange={(e) => setReason(e.target.value)} aria-label="Dispute reason" />
          <div className="flex gap-2">
            <Button size="sm" disabled={busy || reason.trim().length < 5} onClick={raise}>Save dispute</Button>
            <Button size="sm" variant="ghost" onClick={() => setRaising(false)}>Cancel</Button>
          </div>
        </div>
      )}
      <ul className="space-y-2">
        {disputes.map((d) => (
          <li key={d.id} className="rounded-md border p-2">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant={d.status === "OPEN" ? "outline" : "secondary"}>{DISPUTE_STATUS[d.status]}</Badge>
              <span className="text-muted-foreground">{day(d.raisedAt)} · {d.byTransporter ? "from the transporter portal" : "recorded by staff"}</span>
            </div>
            <p className="mt-1">{d.reason}</p>
            {d.status !== "OPEN" && <p className="text-muted-foreground">{d.decidedAt ? `${day(d.decidedAt)}: ` : ""}{d.decisionNote}{d.adjustment !== null ? ` · adjustment ${naira(d.adjustment)}` : ""}</p>}
            {d.status === "OPEN" && canDecide && deciding?.id !== d.id && (
              <div className="mt-2 flex gap-2">
                <Button size="sm" onClick={() => setDeciding({ id: d.id, decision: "accept" })}>Accept as adjustment</Button>
                <Button size="sm" variant="ghost" onClick={() => setDeciding({ id: d.id, decision: "reject" })}>Reject</Button>
              </div>
            )}
            {deciding?.id === d.id && (
              <div className="mt-2 grid gap-2">
                {deciding.decision === "accept" && (
                  <div className="flex flex-wrap items-end gap-2">
                    <div className="grid gap-1">
                      <Label htmlFor={`adj-dir-${d.id}`}>Direction</Label>
                      <select id={`adj-dir-${d.id}`} className="h-9 rounded-md border bg-background px-2 text-sm" value={form.direction} onChange={(e) => setForm({ ...form, direction: e.target.value as "up" | "down" })}>
                        <option value="up">We owe the transporter more</option>
                        <option value="down">The transporter owes more</option>
                      </select>
                    </div>
                    <div className="grid gap-1">
                      <Label htmlFor={`adj-amt-${d.id}`}>Amount (₦)</Label>
                      <Input id={`adj-amt-${d.id}`} inputMode="decimal" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} className="w-40" />
                    </div>
                  </div>
                )}
                <Textarea rows={2} placeholder={deciding.decision === "accept" ? "What was corrected (shown to the transporter)" : "Why it is rejected (shown to the transporter)"} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} aria-label="Decision note" />
                <div className="flex gap-2">
                  <Button size="sm" disabled={busy || (deciding.decision === "accept" ? !validAccept : form.note.trim().length < 3)} onClick={decide}>{deciding.decision === "accept" ? "Accept" : "Reject"}</Button>
                  <Button size="sm" variant="ghost" onClick={() => setDeciding(null)}>Cancel</Button>
                </div>
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** FLT-005: the trip's settlement: gross legs, itemised deductions, net, and what has been paid. */
export function TripSettlement({ transportId, finished, settlement, disputes = [], canDecide = false }: { transportId: string; finished: boolean; settlement: SettlementView | null; disputes?: ApprovedDisputeView[]; canDecide?: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [disputing, setDisputing] = useState(false);
  const [reason, setReason] = useState("");

  const run = async (fn: () => Promise<{ error?: { message: string } | null }>, done: string) => {
    setBusy(true);
    const res = await fn();
    setBusy(false);
    if (res.error) return void toast.error(res.error.message);
    toast.success(done);
    setDisputing(false);
    setReason("");
    router.refresh();
  };
  const prepare = () => run(() => apiPost(`/api/tenant/fleet/transports/${transportId}/settlement`, {}), "Settlement computed.");

  if (!finished && !settlement) return null;
  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-2 pb-2">
        <CardTitle className="flex items-center gap-2 text-base">
          Settlement {settlement && <Badge variant={settlement.status === "APPROVED" ? "default" : "outline"}>{STATUS[settlement.status]}</Badge>}
        </CardTitle>
        {settlement?.status !== "APPROVED" && finished && (
          <Button size="sm" variant="outline" disabled={busy} onClick={prepare}>
            {settlement ? "Recompute" : "Prepare settlement"}
          </Button>
        )}
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        {!settlement ? (
          <p className="text-muted-foreground">Prepare the settlement to fix the transporter&apos;s fee, deductions and net for this trip.</p>
        ) : (
          <>
            <table className="w-full">
              <tbody>
                {settlement.lines.gross.map((l, i) => (
                  <tr key={`g${i}`}>
                    <td className="py-0.5">{l.label}{l.basis ? <span className="text-muted-foreground"> · {l.basis}</span> : null}</td>
                    <td className="py-0.5 text-right tabular-nums">{naira(l.amount)}</td>
                  </tr>
                ))}
                <tr className="border-t font-medium">
                  <td className="py-1">Gross fee</td>
                  <td className="py-1 text-right tabular-nums">{naira(settlement.feeGross)}</td>
                </tr>
                {settlement.lines.deductions.map((l, i) => (
                  <tr key={`d${i}`}>
                    <td className="py-0.5">
                      Less: {l.label}
                      {l.litres ? <span className="text-muted-foreground"> · {l.litres.toLocaleString("en-NG")} L</span> : null}
                      {l.basis ? <span className="text-muted-foreground"> at {l.basis}</span> : null}
                    </td>
                    <td className="py-0.5 text-right tabular-nums">{naira(-l.amount)}</td>
                  </tr>
                ))}
                <tr className="border-t font-semibold">
                  <td className="py-1">{settlement.feeNet < 0 ? "Transporter owes" : "Net payable"}</td>
                  <td className="py-1 text-right tabular-nums">{naira(Math.abs(settlement.feeNet))}</td>
                </tr>
                <tr className="text-muted-foreground">
                  <td className="py-0.5">Paid on this trip</td>
                  <td className="py-0.5 text-right tabular-nums">{naira(settlement.paid)}</td>
                </tr>
              </tbody>
            </table>
            {settlement.disputeReason && settlement.status === "DISPUTED" && <p className="text-muted-foreground">Disputed: {settlement.disputeReason}</p>}
            {settlement.status === "COMPUTED" && !disputing && (
              <div className="flex flex-wrap gap-2">
                <Button size="sm" disabled={busy} onClick={() => run(() => apiPatch(`/api/tenant/fleet/settlements/${settlement.id}`, { action: "approve" }), "Settlement approved.")}>
                  Approve
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setDisputing(true)}>Record a dispute</Button>
                <span className="self-center text-xs text-muted-foreground">Approval must come from someone other than who prepared it.</span>
              </div>
            )}
            {settlement.status === "APPROVED" && <ApprovedDisputes settlementId={settlement.id} disputes={disputes} canDecide={canDecide} />}
            {disputing && (
              <div className="space-y-2">
                <Textarea rows={2} placeholder="What the transporter disputes" value={reason} onChange={(e) => setReason(e.target.value)} aria-label="Dispute reason" />
                <div className="flex gap-2">
                  <Button size="sm" disabled={busy || reason.trim().length < 3} onClick={() => run(() => apiPatch(`/api/tenant/fleet/settlements/${settlement.id}`, { action: "dispute", reason }), "Dispute recorded.")}>
                    Save dispute
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setDisputing(false)}>Cancel</Button>
                </div>
              </div>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
