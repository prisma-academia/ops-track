"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { apiPost } from "@/lib/client/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ReasonDialog } from "@/components/ds";

type Option = { id: string; name?: string; label?: string };

/** FIN-004: record an owner drawing (posts an OwnerDrawing journal). */
export function OwnerDrawingForm({ today, stations, banks }: { today: string; stations: Option[]; banks: Option[] }) {
  const router = useRouter();
  const [amount, setAmount] = useState("");
  const [paidFrom, setPaidFrom] = useState<"cash" | "bank">(banks.length ? "bank" : "cash");
  const [stationId, setStationId] = useState("");
  const [bankAccountId, setBankAccountId] = useState(banks[0]?.id ?? "");
  const [date, setDate] = useState(today);
  const [note, setNote] = useState("");
  const [pending, setPending] = useState(false);
  const value = Number.parseFloat(amount);
  const valid = Number.isFinite(value) && value > 0 && note.trim().length >= 3 && (paidFrom === "cash" || !!bankAccountId);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!valid) return;
    setPending(true);
    const res = await apiPost<{ journal: { number: number } }>("/api/tenant/ledger/owner-drawings", {
      amount: Math.round(value * 100) / 100,
      paidFrom,
      stationId: stationId || null,
      bankAccountId: paidFrom === "bank" ? bankAccountId : null,
      businessDate: date,
      note: note.trim(),
    });
    setPending(false);
    if (res.error) { toast.error(res.error.message); return; }
    toast.success(`Drawing recorded as journal #${res.data!.journal.number}.`);
    setAmount("");
    setNote("");
    router.refresh();
  }

  return (
    <form onSubmit={submit} className="grid gap-3 rounded-xl border bg-card p-4 sm:grid-cols-2 lg:grid-cols-3" aria-label="Record an owner drawing">
      <label className="flex flex-col gap-1 text-sm">
        <span className="text-muted-foreground">Amount (₦)</span>
        <Input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ""))} required />
      </label>
      <label className="flex flex-col gap-1 text-sm">
        <span className="text-muted-foreground">Date</span>
        <Input type="date" value={date} max={today} onChange={(e) => setDate(e.target.value)} required />
      </label>
      <label className="flex flex-col gap-1 text-sm">
        <span className="text-muted-foreground">Taken from</span>
        <select value={paidFrom} onChange={(e) => setPaidFrom(e.target.value as "cash" | "bank")} className="h-9 rounded-md border bg-background px-3">
          <option value="bank">Bank account</option>
          <option value="cash">Station cash</option>
        </select>
      </label>
      {paidFrom === "bank" ? (
        <label className="flex flex-col gap-1 text-sm">
          <span className="text-muted-foreground">Bank account</span>
          <select value={bankAccountId} onChange={(e) => setBankAccountId(e.target.value)} className="h-9 rounded-md border bg-background px-3" required>
            {banks.length ? null : <option value="">No bank accounts yet</option>}
            {banks.map((b) => <option key={b.id} value={b.id}>{b.label}</option>)}
          </select>
        </label>
      ) : null}
      <label className="flex flex-col gap-1 text-sm">
        <span className="text-muted-foreground">Station {paidFrom === "cash" ? "" : "(optional)"}</span>
        <select value={stationId} onChange={(e) => setStationId(e.target.value)} className="h-9 rounded-md border bg-background px-3" required={paidFrom === "cash"}>
          <option value="">{paidFrom === "cash" ? "Choose a station" : "Not tied to a station"}</option>
          {stations.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
      </label>
      <label className="flex flex-col gap-1 text-sm sm:col-span-2 lg:col-span-1">
        <span className="text-muted-foreground">What for</span>
        <Input value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} required />
      </label>
      <div className="flex items-end">
        <Button type="submit" disabled={!valid || pending}>{pending ? "Recording…" : "Record drawing"}</Button>
      </div>
    </form>
  );
}

/** Void a drawing with a reason (posts a reversal). */
export function VoidDrawingButton({ id, number }: { id: string; number: number }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  async function run(reason: string) {
    const res = await apiPost(`/api/tenant/ledger/owner-drawings/${id}/void`, { reason });
    if (res.error) { toast.error(res.error.message); return false; }
    toast.success(`Drawing #${number} voided.`);
    router.refresh();
    return true;
  }
  return (
    <>
      <Button type="button" variant="outline" size="sm" onClick={() => setOpen(true)}>Void</Button>
      <ReasonDialog open={open} onOpenChange={setOpen} title={`Void drawing #${number}`} description="A reversal is posted today; the original stays in the books." confirmLabel="Void drawing" onConfirm={run} />
    </>
  );
}
