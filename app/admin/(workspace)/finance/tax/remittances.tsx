"use client";

import { useState } from "react";
import { toast } from "sonner";
import { apiPost } from "@/lib/client/api";
import { formatMoney } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ReasonDialog, StatusBadge } from "@/components/ds";

export type Remittance = { id: string; kind: "VAT" | "WHT"; period: string; amount: string; paidOn: string; paidFrom: "bank" | "cash"; reference: string | null; note: string | null; posted: boolean; voidedAt: string | null; voidReason: string | null };

/**
 * FIN-011: VAT and WHT paid over to NRS for the month shown, what is still
 * owed, and (owner) recording a payment or voiding a wrong one.
 */
export function RemittancesSection({ period, today, remittances, owed, isOwner, onChanged }: {
  period: string; today: string; remittances: Remittance[]; owed: { vat: string; wht: string; vatRemitted: string; whtRemitted: string }; isOwner: boolean; onChanged: () => void;
}) {
  const [kind, setKind] = useState<"VAT" | "WHT">("VAT");
  const [amount, setAmount] = useState("");
  const [paidOn, setPaidOn] = useState(today);
  const [paidFrom, setPaidFrom] = useState<"bank" | "cash">("bank");
  const [reference, setReference] = useState("");
  const [busy, setBusy] = useState(false);
  const [voiding, setVoiding] = useState<Remittance | null>(null);

  async function record(e: React.FormEvent) {
    e.preventDefault();
    const n = Number(amount.replace(/,/g, ""));
    if (!Number.isFinite(n) || n <= 0) return toast.error("Enter the amount paid.");
    setBusy(true);
    const res = await apiPost("/api/tenant/finance/tax/remittances", { kind, period, amount: n, paidOn, paidFrom, reference: reference.trim() || null });
    setBusy(false);
    if (res.error) return toast.error(res.error.message);
    toast.success(`${kind} payment for ${period} recorded and posted to the books.`);
    setAmount(""); setReference("");
    onChanged();
  }

  async function voidOne(reason: string) {
    if (!voiding) return false;
    const res = await apiPost(`/api/tenant/finance/tax/remittances/${voiding.id}/void`, { reason });
    if (res.error) { toast.error(res.error.message); return false; }
    toast.success("Voided; its journal is reversed.");
    onChanged();
    return true;
  }

  const vatLeft = Number(owed.vat);
  const whtLeft = Number(owed.wht);
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-lg font-semibold">Paid to NRS for {period}</h2>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="rounded-xl border bg-card p-4 text-sm">
          <p className="text-xs text-muted-foreground">VAT paid</p>
          <p className="text-xl font-semibold tabular-nums">{formatMoney(owed.vatRemitted)}</p>
          <p className={`text-xs ${vatLeft > 0 ? "text-amber-700 dark:text-amber-400" : "text-muted-foreground"}`}>{vatLeft > 0 ? `${formatMoney(owed.vat)} still to pay` : vatLeft < 0 ? `${formatMoney(-vatLeft)} more paid than charged` : "Nothing left to pay"}</p>
        </div>
        <div className="rounded-xl border bg-card p-4 text-sm">
          <p className="text-xs text-muted-foreground">WHT paid (withheld from suppliers)</p>
          <p className="text-xl font-semibold tabular-nums">{formatMoney(owed.whtRemitted)}</p>
          <p className={`text-xs ${whtLeft > 0 ? "text-amber-700 dark:text-amber-400" : "text-muted-foreground"}`}>{whtLeft > 0 ? `${formatMoney(owed.wht)} still to pay` : whtLeft < 0 ? `${formatMoney(-whtLeft)} more paid than withheld` : "Nothing left to pay"}</p>
        </div>
      </div>
      {remittances.length ? (
        <div className="overflow-x-auto rounded-xl border">
          <table className="w-full text-sm">
            <thead className="border-b bg-muted/40 text-left text-xs text-muted-foreground">
              <tr><th className="px-3 py-2">Paid on</th><th className="px-3 py-2">Tax</th><th className="px-3 py-2">From</th><th className="px-3 py-2">Reference</th><th className="px-3 py-2 text-right">Amount</th><th className="px-3 py-2">Status</th>{isOwner ? <th className="px-3 py-2"><span className="sr-only">Actions</span></th> : null}</tr>
            </thead>
            <tbody className="divide-y">
              {remittances.map((r) => (
                <tr key={r.id} className={r.voidedAt ? "text-muted-foreground" : ""}>
                  <td className="whitespace-nowrap px-3 py-2">{r.paidOn}</td>
                  <td className="px-3 py-2">{r.kind}</td>
                  <td className="px-3 py-2">{r.paidFrom === "cash" ? "Cash" : "Bank"}</td>
                  <td className="px-3 py-2">{r.reference ?? "—"}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{formatMoney(r.amount)}</td>
                  <td className="px-3 py-2">
                    {r.voidedAt ? <StatusBadge tone="neutral">Voided: {r.voidReason}</StatusBadge> : r.posted ? <StatusBadge tone="success">Posted</StatusBadge> : <StatusBadge tone="warning">Not posted yet</StatusBadge>}
                  </td>
                  {isOwner ? <td className="px-3 py-2 text-right">{!r.voidedAt ? <Button size="sm" variant="ghost" onClick={() => setVoiding(r)}>Void…</Button> : null}</td> : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <p className="text-sm text-muted-foreground">No payment to NRS recorded for this month.</p>}
      {isOwner ? (
        <form onSubmit={record} className="grid gap-3 rounded-xl border bg-card p-4 sm:grid-cols-6">
          <div className="space-y-1.5">
            <Label htmlFor="rem-kind">Tax</Label>
            <select id="rem-kind" value={kind} onChange={(e) => setKind(e.target.value as "VAT" | "WHT")} className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm">
              <option value="VAT">VAT</option>
              <option value="WHT">WHT</option>
            </select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="rem-amount">Amount (₦)</Label>
            <Input id="rem-amount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder={String(Math.max(0, kind === "VAT" ? vatLeft : whtLeft))} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="rem-date">Paid on</Label>
            <Input id="rem-date" type="date" max={today} value={paidOn} onChange={(e) => setPaidOn(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="rem-from">Paid from</Label>
            <select id="rem-from" value={paidFrom} onChange={(e) => setPaidFrom(e.target.value as "bank" | "cash")} className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm">
              <option value="bank">Bank</option>
              <option value="cash">Cash</option>
            </select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="rem-ref">NRS reference</Label>
            <Input id="rem-ref" value={reference} onChange={(e) => setReference(e.target.value)} />
          </div>
          <div className="flex items-end">
            <Button type="submit" disabled={busy}>{busy ? "Saving…" : "Record payment"}</Button>
          </div>
        </form>
      ) : <p className="text-xs text-muted-foreground">Only the business owner can record payments to NRS.</p>}
      <ReasonDialog
        open={voiding !== null}
        onOpenChange={(o) => { if (!o) setVoiding(null); }}
        title="Void this tax payment?"
        description="Its journal is reversed today and the month shows the tax as unpaid again. Say why (for example: entered twice)."
        confirmLabel="Void payment"
        onConfirm={voidOne}
      />
    </section>
  );
}
