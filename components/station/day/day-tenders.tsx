"use client";

import { useCallback, useEffect, useState } from "react";
import { CircleAlert, CircleCheck, FileText, Trash2 } from "lucide-react";
import { apiDelete, apiGet, apiPost } from "@/lib/client/api";
import { uploadThroughServer } from "@/lib/client-upload";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

/** STN-004 (US-3.4): how the day's sales were paid, with short/over shown live. */

type Method = "CASH" | "POS" | "TRANSFER" | "CLIENT_ACCOUNT" | "VOUCHER" | "CREDIT_SALE";
type Tender = { id: string; method: Method; amount: number; reference: string | null; evidenceUrl: string | null };
const METHOD: Record<Method, string> = {
  CASH: "Cash counted",
  POS: "POS",
  TRANSFER: "Bank transfer",
  CLIENT_ACCOUNT: "Client account",
  VOUCHER: "Voucher",
  CREDIT_SALE: "Credit sale",
};
const naira = (n: number) => `₦${n.toLocaleString("en-NG", { maximumFractionDigits: 2 })}`;

export function DayTenders({
  base,
  dayId,
  editable,
  salesValue,
  recorded,
  onChange,
}: {
  base: string;
  dayId: string;
  editable: boolean;
  salesValue: number;
  recorded: { pos: number; transfer: number };
  onChange: () => void;
}) {
  const url = `${base}/${dayId}/tenders`;
  const [rows, setRows] = useState<Tender[] | null>(null);
  const [form, setForm] = useState<{ method: Method; amount: string; reference: string; file: File | null }>({ method: "CASH", amount: "", reference: "", file: null });
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await apiGet<Tender[]>(url);
    if (res.error) setError(res.error.message);
    else setRows(res.data ?? []);
  }, [url]);

  useEffect(() => {
    let live = true;
    void apiGet<Tender[]>(url).then((res) => {
      if (!live) return;
      if (res.error) setError(res.error.message);
      else setRows(res.data ?? []);
    });
    return () => {
      live = false;
    };
  }, [url]);

  async function post(body: object) {
    const res = await apiPost(url, body);
    if (res.error) {
      setError(res.error.message);
      return false;
    }
    return true;
  }

  async function add(e: React.FormEvent) {
    e.preventDefault();
    setPending(true);
    setError(null);
    let evidenceUrl: string | null = null;
    if (form.file) {
      const up = await uploadThroughServer("/api/tenant/upload/direct?kind=receipt", form.file);
      if (!up.ok) {
        setPending(false);
        return setError(up.message);
      }
      evidenceUrl = up.publicUrl;
    }
    const done = await post({ method: form.method, amount: Number(form.amount), reference: form.reference || null, evidenceUrl });
    setPending(false);
    if (!done) return;
    setForm({ method: "CASH", amount: "", reference: "", file: null });
    await load();
    onChange();
  }

  async function fillRecorded() {
    setPending(true);
    setError(null);
    const have = new Set((rows ?? []).map((r) => r.method));
    if (recorded.pos > 0 && !have.has("POS")) await post({ method: "POS", amount: recorded.pos, reference: "From recorded sales" });
    if (recorded.transfer > 0 && !have.has("TRANSFER")) await post({ method: "TRANSFER", amount: recorded.transfer, reference: "From recorded sales" });
    setPending(false);
    await load();
    onChange();
  }

  async function remove(id: string) {
    const res = await apiDelete(`${url}/${id}`);
    if (res.error) return setError(res.error.message);
    await load();
    onChange();
  }

  const total = (rows ?? []).reduce((s, r) => s + r.amount, 0);
  const gap = Math.round((total - salesValue) * 100) / 100;
  const have = new Set((rows ?? []).map((r) => r.method));
  const canFill = editable && ((recorded.pos > 0 && !have.has("POS")) || (recorded.transfer > 0 && !have.has("TRANSFER")));

  return (
    <section className="flex flex-col gap-3" aria-labelledby={`tenders-${dayId}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 id={`tenders-${dayId}`} className="font-medium">Tenders</h4>
        {rows && salesValue > 0 ? (
          gap === 0 ? (
            <span className="inline-flex items-center gap-1 text-sm"><CircleCheck className="size-4 text-emerald-600 dark:text-emerald-400" aria-hidden />Balanced with sales</span>
          ) : (
            <span className="inline-flex items-center gap-1 text-sm font-medium">
              <CircleAlert className={`size-4 ${gap < 0 ? "text-red-600 dark:text-red-400" : "text-amber-500"}`} aria-hidden />
              {gap < 0 ? `Short ${naira(-gap)}` : `Over ${naira(gap)}`}
            </span>
          )
        ) : null}
      </div>

      {rows === null ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">No tenders yet. Enter the cash counted and each POS, transfer or credit total.</p>
      ) : (
        <ul className="divide-y divide-border rounded-md border border-border text-sm">
          {rows.map((r) => (
            <li key={r.id} className="flex items-center justify-between gap-3 px-3 py-2">
              <span>
                {METHOD[r.method]}
                {r.reference ? <span className="text-muted-foreground"> · {r.reference}</span> : null}
                {r.evidenceUrl ? (
                  <a href={r.evidenceUrl} target="_blank" rel="noreferrer" className="ml-2 inline-flex items-center gap-1 text-xs underline-offset-2 hover:underline">
                    <FileText className="size-3" aria-hidden />Evidence
                  </a>
                ) : null}
              </span>
              <span className="flex items-center gap-2">
                <span className="font-mono">{naira(r.amount)}</span>
                {editable ? (
                  <Button size="icon" variant="ghost" aria-label={`Remove ${METHOD[r.method]} ${naira(r.amount)}`} onClick={() => void remove(r.id)}>
                    <Trash2 className="size-4" aria-hidden />
                  </Button>
                ) : null}
              </span>
            </li>
          ))}
          <li className="flex justify-between px-3 py-2 font-medium">
            <span>Total against sales of {naira(salesValue)}</span>
            <span className="font-mono">{naira(total)}</span>
          </li>
        </ul>
      )}

      {editable ? (
        <form onSubmit={add} className="flex flex-wrap items-end gap-2">
          <div className="flex flex-col gap-1">
            <Label htmlFor={`t-method-${dayId}`} className="text-xs">Method</Label>
            <Select value={form.method} onValueChange={(v) => setForm((f) => ({ ...f, method: v as Method }))}>
              <SelectTrigger id={`t-method-${dayId}`} className="w-40"><SelectValue /></SelectTrigger>
              <SelectContent>
                {(Object.keys(METHOD) as Method[]).map((m) => (
                  <SelectItem key={m} value={m}>{METHOD[m]}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor={`t-amount-${dayId}`} className="text-xs">Amount (₦)</Label>
            <Input id={`t-amount-${dayId}`} type="number" min={0} step="0.01" inputMode="decimal" className="w-36" required value={form.amount} onChange={(e) => setForm((f) => ({ ...f, amount: e.target.value }))} />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor={`t-ref-${dayId}`} className="text-xs">Reference (optional)</Label>
            <Input id={`t-ref-${dayId}`} className="w-40" maxLength={120} value={form.reference} onChange={(e) => setForm((f) => ({ ...f, reference: e.target.value }))} />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor={`t-file-${dayId}`} className="text-xs">Evidence (optional)</Label>
            <Input id={`t-file-${dayId}`} type="file" className="w-56" accept="image/jpeg,image/png,image/webp,application/pdf" onChange={(e) => setForm((f) => ({ ...f, file: e.target.files?.[0] ?? null }))} />
          </div>
          <Button type="submit" size="sm" disabled={pending || form.amount === ""}>Add</Button>
          {canFill ? (
            <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => void fillRecorded()}>
              Use recorded POS and transfers
            </Button>
          ) : null}
        </form>
      ) : null}
      {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
    </section>
  );
}
