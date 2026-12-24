"use client";

import { useCallback, useEffect, useState } from "react";
import { CircleAlert, CircleCheck, Clock, FileText } from "lucide-react";
import { apiGet, apiPost } from "@/lib/client/api";
import { uploadThroughServer } from "@/lib/client-upload";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

/** STN-008 (US-4.1): cash in hand, safe drops and bank lodgements for one station. */

type Movement = {
  id: string;
  type: "SAFE_DROP" | "LODGEMENT";
  status: "RECORDED" | "CONFIRMED" | "DISPUTED" | "VOIDED";
  amount: number;
  occurredAt: string;
  bank: string | null;
  reference: string | null;
  slipUrl: string | null;
  note: string | null;
  decisionNote: string | null;
  recordedBy: string | null;
  decidedBy: string | null;
  mine: boolean;
};
type Data = {
  position: { collected: number; lodged: number; cashExpenses: number; inHand: number; inSafe: number; inTills: number; awaitingBank: { amount: number; count: number } };
  accounts: { id: string; label: string }[];
  movements: Movement[];
};

const naira = (n: number) => `₦${n.toLocaleString("en-NG", { maximumFractionDigits: 2 })}`;
const day = (iso: string) => new Date(iso).toLocaleString("en-NG", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

function Status({ m }: { m: Movement }) {
  if (m.type === "SAFE_DROP") return m.status === "VOIDED" ? <span className="text-muted-foreground">Voided</span> : <span>In the safe</span>;
  if (m.status === "CONFIRMED") return <span className="inline-flex items-center gap-1"><CircleCheck className="size-4 text-emerald-600 dark:text-emerald-400" aria-hidden />Confirmed by bank</span>;
  if (m.status === "DISPUTED") return <span className="inline-flex items-center gap-1"><CircleAlert className="size-4 text-red-600 dark:text-red-400" aria-hidden />Disputed</span>;
  if (m.status === "VOIDED") return <span className="text-muted-foreground">Voided</span>;
  return <span className="inline-flex items-center gap-1"><Clock className="size-4 text-amber-500" aria-hidden />Awaiting bank</span>;
}

export function CashCustody({ stationId, canRecord, canConfirm, isOwner }: { stationId: string; canRecord: boolean; canConfirm: boolean; isOwner: boolean }) {
  const url = `/api/tenant/stations/${stationId}/cash`;
  const [data, setData] = useState<Data | null>(null);
  const [form, setForm] = useState<{ type: "SAFE_DROP" | "LODGEMENT"; amount: string; bankAccountId: string; reference: string; file: File | null }>({ type: "SAFE_DROP", amount: "", bankAccountId: "", reference: "", file: null });
  const [acting, setActing] = useState<{ id: string; action: "dispute" | "void" } | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const load = useCallback(async () => {
    const res = await apiGet<Data>(url);
    if (res.error) setMessage({ ok: false, text: res.error.message });
    else if (res.data) setData(res.data);
  }, [url]);

  useEffect(() => {
    let live = true;
    void apiGet<Data>(url).then((res) => {
      if (!live) return;
      if (res.error) setMessage({ ok: false, text: res.error.message });
      else if (res.data) setData(res.data);
    });
    return () => {
      live = false;
    };
  }, [url]);

  async function record(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMessage(null);
    let slipUrl: string | null = null;
    if (form.file) {
      const up = await uploadThroughServer("/api/tenant/upload/direct?kind=receipt", form.file);
      if (!up.ok) {
        setBusy(false);
        return setMessage({ ok: false, text: up.message });
      }
      slipUrl = up.publicUrl;
    }
    const res = await apiPost(url, {
      type: form.type,
      amount: Number(form.amount),
      bankAccountId: form.type === "LODGEMENT" ? form.bankAccountId || null : null,
      reference: form.type === "LODGEMENT" ? form.reference || null : null,
      slipUrl,
    });
    setBusy(false);
    if (res.error) return setMessage({ ok: false, text: res.error.message });
    setMessage({ ok: true, text: form.type === "LODGEMENT" ? "Lodgement recorded. Someone else confirms it once the bank credit shows." : "Safe drop recorded." });
    setForm((f) => ({ ...f, amount: "", reference: "", file: null }));
    await load();
  }

  async function decide(m: Movement, action: "confirm" | "dispute" | "void") {
    setBusy(true);
    setMessage(null);
    const res = await apiPost(`${url}/${m.id}`, { action, note: action === "confirm" ? null : note });
    setBusy(false);
    if (res.error) return setMessage({ ok: false, text: res.error.message });
    setActing(null);
    setNote("");
    await load();
  }

  if (!data) return null;
  const p = data.position;
  const lodgement = form.type === "LODGEMENT";

  return (
    <Card>
      <CardHeader>
        <CardTitle>Cash custody</CardTitle>
        <CardDescription>Cash taken at the pumps, what&apos;s in the safe and what has gone to the bank.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-5">
        <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          <div>
            <dt className="text-xs text-muted-foreground">Cash in hand</dt>
            <dd className="text-lg font-semibold tabular-nums">{naira(p.inHand)}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">In the safe</dt>
            <dd className="text-lg font-semibold tabular-nums">{naira(p.inSafe)}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Still in the tills</dt>
            <dd className="text-lg font-semibold tabular-nums">{naira(p.inTills)}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Lodged, awaiting bank</dt>
            <dd className="text-lg font-semibold tabular-nums">{naira(p.awaitingBank.amount)}</dd>
            {p.awaitingBank.count ? <dd className="text-xs text-muted-foreground">{p.awaitingBank.count} slip{p.awaitingBank.count === 1 ? "" : "s"}</dd> : null}
          </div>
        </dl>
        <p className="text-xs text-muted-foreground">
          {naira(p.collected)} cash taken on station days − {naira(p.lodged)} lodged − {naira(p.cashExpenses)} cash expenses.
        </p>

        {canRecord ? (
          <form onSubmit={record} className="flex flex-wrap items-end gap-3 rounded-md border border-border p-3">
            <div className="flex flex-col gap-1">
              <Label htmlFor={`cash-type-${stationId}`} className="text-xs">Record</Label>
              <Select value={form.type} onValueChange={(v) => setForm((f) => ({ ...f, type: v as "SAFE_DROP" | "LODGEMENT" }))}>
                <SelectTrigger id={`cash-type-${stationId}`} className="w-40"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="SAFE_DROP">Safe drop</SelectItem>
                  <SelectItem value="LODGEMENT">Bank lodgement</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor={`cash-amount-${stationId}`} className="text-xs">Amount (₦)</Label>
              <Input id={`cash-amount-${stationId}`} className="w-36" inputMode="decimal" required value={form.amount} onChange={(e) => setForm((f) => ({ ...f, amount: e.target.value }))} />
            </div>
            {lodgement ? (
              <>
                <div className="flex flex-col gap-1">
                  <Label htmlFor={`cash-bank-${stationId}`} className="text-xs">Bank account</Label>
                  <Select value={form.bankAccountId} onValueChange={(v) => setForm((f) => ({ ...f, bankAccountId: v }))}>
                    <SelectTrigger id={`cash-bank-${stationId}`} className="w-64"><SelectValue placeholder="Choose account" /></SelectTrigger>
                    <SelectContent>
                      {data.accounts.map((a) => (
                        <SelectItem key={a.id} value={a.id}>{a.label}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="flex flex-col gap-1">
                  <Label htmlFor={`cash-ref-${stationId}`} className="text-xs">Teller / slip number</Label>
                  <Input id={`cash-ref-${stationId}`} className="w-40" required value={form.reference} onChange={(e) => setForm((f) => ({ ...f, reference: e.target.value }))} />
                </div>
                <div className="flex flex-col gap-1">
                  <Label htmlFor={`cash-slip-${stationId}`} className="text-xs">Slip photo</Label>
                  <Input id={`cash-slip-${stationId}`} type="file" accept="image/*,application/pdf" className="w-56" onChange={(e) => setForm((f) => ({ ...f, file: e.target.files?.[0] ?? null }))} />
                </div>
              </>
            ) : null}
            <Button type="submit" size="sm" disabled={busy || !form.amount || (lodgement && (!form.bankAccountId || !form.reference))}>
              Save
            </Button>
          </form>
        ) : null}

        {message ? <p role="status" className={message.ok ? "text-sm text-muted-foreground" : "text-sm text-destructive"}>{message.text}</p> : null}

        {data.movements.length ? (
          <div className="overflow-x-auto rounded-md border border-border">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-muted-foreground">
                  <th className="p-2 font-medium">When</th>
                  <th className="p-2 font-medium">What</th>
                  <th className="p-2 text-right font-medium">Amount</th>
                  <th className="p-2 font-medium">Status</th>
                  <th className="p-2"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {data.movements.map((m) => {
                  const confirmable = canConfirm && m.type === "LODGEMENT" && (m.status === "RECORDED" || m.status === "DISPUTED") && (!m.mine || isOwner);
                  const voidable = (m.mine || isOwner) && (m.status === "RECORDED" || m.status === "DISPUTED");
                  return (
                    <tr key={m.id} className={m.status === "VOIDED" ? "text-muted-foreground line-through decoration-1" : undefined}>
                      <td className="p-2 whitespace-nowrap">{day(m.occurredAt)}</td>
                      <td className="p-2">
                        {m.type === "SAFE_DROP" ? "Safe drop" : `Lodgement · ${m.bank ?? ""} · ${m.reference ?? ""}`}
                        {m.slipUrl ? (
                          <a href={m.slipUrl} target="_blank" rel="noreferrer" className="ml-2 inline-flex items-center gap-1 text-xs underline-offset-2 hover:underline">
                            <FileText className="size-3" aria-hidden />Slip
                          </a>
                        ) : null}
                        <span className="block text-xs text-muted-foreground">by {m.recordedBy}{m.decisionNote ? ` · “${m.decisionNote}”` : ""}</span>
                      </td>
                      <td className="p-2 text-right font-mono">{naira(m.amount)}</td>
                      <td className="p-2"><Status m={m} /></td>
                      <td className="p-2">
                        {acting?.id === m.id ? (
                          <div className="flex flex-wrap items-center gap-2">
                            <Input aria-label={acting.action === "dispute" ? "What doesn't match the bank?" : "Why is this entry wrong?"} placeholder={acting.action === "dispute" ? "What doesn't match?" : "Why is it wrong?"} className="h-8 w-48" autoFocus value={note} onChange={(e) => setNote(e.target.value)} />
                            <Button size="sm" variant="destructive" disabled={busy || !note.trim()} onClick={() => void decide(m, acting.action)}>{acting.action === "dispute" ? "Dispute" : "Void"}</Button>
                            <Button size="sm" variant="ghost" onClick={() => setActing(null)}>Cancel</Button>
                          </div>
                        ) : (
                          <div className="flex flex-wrap gap-1">
                            {confirmable ? <Button size="sm" variant="outline" disabled={busy} onClick={() => void decide(m, "confirm")}>Confirm</Button> : null}
                            {confirmable && m.status === "RECORDED" ? <Button size="sm" variant="ghost" onClick={() => setActing({ id: m.id, action: "dispute" })}>Dispute…</Button> : null}
                            {voidable ? <Button size="sm" variant="ghost" onClick={() => setActing({ id: m.id, action: "void" })}>Void…</Button> : null}
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}
