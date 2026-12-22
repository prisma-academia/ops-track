"use client";

import { useCallback, useEffect, useState } from "react";
import { CircleAlert, CircleCheck, Clock, FileText } from "lucide-react";
import { apiGet, apiPost } from "@/lib/client/api";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/** STN-006 (US-3.5): verify the day's POS and transfer payments in bulk. */

type Payment = {
  id: string;
  method: "POS" | "TRANSFER";
  amount: number;
  status: "PENDING" | "APPROVED" | "REJECTED" | "PARTIAL";
  reason: string | null;
  receiptUrl: string | null;
  bank: string | null;
  product: string;
  litres: number;
  recordedBy: string;
  ownRecord: boolean;
};
type Result = { paymentId: string; ok: boolean; error?: string };
const naira = (n: number) => `₦${n.toLocaleString("en-NG", { maximumFractionDigits: 2 })}`;

function Status({ p }: { p: Payment }) {
  if (p.status === "APPROVED") return <span className="inline-flex items-center gap-1"><CircleCheck className="size-4 text-emerald-600 dark:text-emerald-400" aria-hidden />Verified</span>;
  if (p.status === "REJECTED") return <span className="inline-flex items-center gap-1"><CircleAlert className="size-4 text-red-600 dark:text-red-400" aria-hidden />Rejected</span>;
  return <span className="inline-flex items-center gap-1"><Clock className="size-4 text-amber-500" aria-hidden />Pending</span>;
}

export function DayPayments({ base, dayId, canReview, isOwner, onChange }: { base: string; dayId: string; canReview: boolean; isOwner: boolean; onChange: () => void }) {
  const url = `${base}/${dayId}/payments`;
  const [rows, setRows] = useState<Payment[] | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const load = useCallback(async () => {
    const res = await apiGet<Payment[]>(url);
    if (res.error) setMessage({ ok: false, text: res.error.message });
    else setRows(res.data ?? []);
  }, [url]);

  useEffect(() => {
    let live = true;
    void apiGet<Payment[]>(url).then((res) => {
      if (!live) return;
      if (res.error) setMessage({ ok: false, text: res.error.message });
      else setRows(res.data ?? []);
    });
    return () => {
      live = false;
    };
  }, [url]);

  if (!rows || rows.length === 0) return null;
  const selectable = rows.filter((r) => r.status === "PENDING" && (isOwner || !r.ownRecord));
  const allPicked = selectable.length > 0 && selectable.every((r) => picked.has(r.id));
  const toggle = (id: string, on: boolean) =>
    setPicked((s) => {
      const next = new Set(s);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  async function review(status: "APPROVED" | "REJECTED") {
    setPending(true);
    setMessage(null);
    const res = await apiPost<Result[]>(url, { paymentIds: [...picked], status, reason: status === "REJECTED" ? reason : null });
    setPending(false);
    if (res.error) return setMessage({ ok: false, text: res.error.message });
    const results = res.data ?? [];
    const failed = results.filter((r) => !r.ok);
    setMessage(
      failed.length
        ? { ok: false, text: `${results.length - failed.length} done, ${failed.length} not: ${failed.map((f) => f.error).filter(Boolean).slice(0, 2).join("; ")}` }
        : { ok: true, text: `${results.length} payment${results.length === 1 ? "" : "s"} ${status === "APPROVED" ? "verified" : "rejected"}.` },
    );
    setPicked(new Set());
    setRejecting(false);
    setReason("");
    await load();
    onChange();
  }

  const pendingTotal = rows.filter((r) => r.status === "PENDING").reduce((s, r) => s + r.amount, 0);

  return (
    <section className="flex flex-col gap-3" aria-labelledby={`payments-${dayId}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 id={`payments-${dayId}`} className="font-medium">Payments to verify</h4>
        {pendingTotal > 0 ? <span className="text-sm text-muted-foreground">{naira(pendingTotal)} pending</span> : null}
      </div>
      <div className="overflow-x-auto rounded-md border border-border">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-muted-foreground">
              <th className="w-10 p-2">
                {canReview && selectable.length ? (
                  <Checkbox aria-label="Select all pending payments" checked={allPicked} onCheckedChange={(v) => setPicked(v ? new Set(selectable.map((r) => r.id)) : new Set())} />
                ) : null}
              </th>
              <th className="p-2 font-medium">Payment</th>
              <th className="p-2 font-medium">Account</th>
              <th className="p-2 font-medium">Recorded by</th>
              <th className="p-2 text-right font-medium">Amount</th>
              <th className="p-2 font-medium">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {rows.map((r) => {
              const can = canReview && r.status === "PENDING" && (isOwner || !r.ownRecord);
              return (
                <tr key={r.id}>
                  <td className="p-2">
                    {can ? <Checkbox aria-label={`Select ${r.method} ${naira(r.amount)}`} checked={picked.has(r.id)} onCheckedChange={(v) => toggle(r.id, !!v)} /> : null}
                  </td>
                  <td className="p-2">
                    {r.method === "POS" ? "POS" : "Transfer"} <span className="text-muted-foreground">· {r.product} {r.litres.toLocaleString("en-NG")} L</span>
                    {r.receiptUrl ? (
                      <a href={r.receiptUrl} target="_blank" rel="noreferrer" className="ml-2 inline-flex items-center gap-1 text-xs underline-offset-2 hover:underline">
                        <FileText className="size-3" aria-hidden />Receipt
                      </a>
                    ) : null}
                  </td>
                  <td className="p-2 text-muted-foreground">{r.bank ?? "—"}</td>
                  <td className="p-2">{r.recordedBy}{r.ownRecord && !isOwner ? <span className="text-xs text-muted-foreground"> (you: someone else must verify)</span> : null}</td>
                  <td className="p-2 text-right font-mono">{naira(r.amount)}</td>
                  <td className="p-2"><Status p={r} />{r.reason ? <span className="block text-xs text-muted-foreground">{r.reason}</span> : null}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {canReview && picked.size > 0 ? (
        rejecting ? (
          <div className="flex flex-wrap items-end gap-2">
            <div className="flex min-w-64 flex-1 flex-col gap-1">
              <Label htmlFor={`reject-${dayId}`} className="text-xs">Why are these rejected?</Label>
              <Input id={`reject-${dayId}`} autoFocus maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
            </div>
            <Button size="sm" variant="destructive" disabled={pending || !reason.trim()} onClick={() => void review("REJECTED")}>Reject {picked.size}</Button>
            <Button size="sm" variant="ghost" onClick={() => setRejecting(false)}>Cancel</Button>
          </div>
        ) : (
          <div className="flex flex-wrap gap-2">
            <Button size="sm" disabled={pending} onClick={() => void review("APPROVED")}>Verify {picked.size} selected</Button>
            <Button size="sm" variant="outline" disabled={pending} onClick={() => setRejecting(true)}>Reject selected…</Button>
          </div>
        )
      ) : null}
      {message ? <p role="status" className={message.ok ? "text-sm text-muted-foreground" : "text-sm text-destructive"}>{message.text}</p> : null}
    </section>
  );
}
