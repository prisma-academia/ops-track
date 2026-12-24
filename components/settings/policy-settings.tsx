"use client";

import { useEffect, useState } from "react";
import { apiGet, apiPut } from "@/lib/client/api";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

/** TEN-003: the owner's operating policies, saved as dated versions. */

const PRODUCTS = ["PMS", "AGO", "DPK", "LPG"] as const;
type Product = (typeof PRODUCTS)[number];
type Policy = {
  currency: "NGN";
  timezone: string;
  measurementMode: "DIP" | "HYBRID" | "METER";
  tolerances: { transitLossPct: Record<Product, number>; stockVariancePct: Record<Product, number>; cashShort: number };
  approvals: { expenseAmount: number; ownerMaySelfApprove: boolean; driverCashAmount: number };
  documents: { blockDispatchOnExpired: boolean };
  pricing: { autoApprovePct: number; backdateHours: number };
  cash: { lodgementConfirmDays: number };
  /** Q2 / R2-1: VAT reversal on write-offs (off by default); credit notes always reverse VAT. */
  invoicing?: { reverseVatOnWriteOff: boolean };
  fills: { voidSecondPersonAmount: number };
  /** Q2: VAT reversal on write-offs and credit notes (off by default). */
  invoicing?: { reverseVatOnCredit: boolean };
  /** COM-005: offlineAllowanceHours (older saved policies come back with the default 6). */
  fills: { voidSecondPersonAmount: number; offlineAllowanceHours?: number };
  litreTests: { tolerancePct: number; testIntervalDays: number; calibrationIntervalDays: number };
};
type Version = { version: number; effectiveFrom: string; note: string | null; by: string };

const MODES: Record<Policy["measurementMode"], string> = {
  DIP: "Dip only: stock is measured by dipping tanks",
  HYBRID: "Dip and meter: both are recorded and compared",
  METER: "Meter: pump totalisers drive sales; dips check them",
};

function Num({ id, label, value, onChange, step = "0.1", suffix }: { id: string; label: string; value: number; onChange: (v: number) => void; step?: string; suffix?: string }) {
  return (
    <div className="flex flex-col gap-1">
      <Label htmlFor={id} className="text-xs">
        {label}
      </Label>
      <div className="flex items-center gap-1">
        <Input id={id} type="number" min={0} step={step} inputMode="decimal" className="w-28" value={Number.isFinite(value) ? value : ""}
          onChange={(e) => onChange(e.target.value === "" ? 0 : Number(e.target.value))} />
        {suffix ? <span className="text-sm text-muted-foreground">{suffix}</span> : null}
      </div>
    </div>
  );
}

export function PolicySettings() {
  const [policy, setPolicy] = useState<Policy | null>(null);
  const [history, setHistory] = useState<Version[]>([]);
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);

  type Loaded = { current: Policy & { version: number }; history: Version[] };
  function apply(res: { data: Loaded | null; error: { message: string } | null }) {
    if (res.data) {
      const { version: _v, ...current } = res.data.current;
      void _v;
      setPolicy(current);
      setHistory(res.data.history);
    } else setStatus({ ok: false, text: res.error?.message ?? "Couldn't load policies." });
  }
  const load = async () => apply(await apiGet<Loaded>("/api/tenant/policy"));
  useEffect(() => {
    let live = true;
    void apiGet<Loaded>("/api/tenant/policy").then((res) => {
      if (live) apply(res);
    });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const tol = (kind: "transitLossPct" | "stockVariancePct", p: Product, v: number) =>
    setPolicy((x) => (x ? { ...x, tolerances: { ...x.tolerances, [kind]: { ...x.tolerances[kind], [p]: v } } } : x));

  async function save() {
    if (!policy) return;
    setSaving(true);
    setStatus(null);
    const res = await apiPut<{ version: number }>("/api/tenant/policy", { policy, note: note || null });
    setSaving(false);
    if (res.error) return setStatus({ ok: false, text: res.error.message });
    setNote("");
    setStatus({ ok: true, text: `Saved as version ${res.data?.version}. It applies from now; past days keep the rules they had.` });
    await load();
  }

  if (!policy) return <p className="text-sm text-muted-foreground">{status?.text ?? "Loading…"}</p>;

  return (
    <div className="flex flex-col gap-6">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Operations</CardTitle>
          <CardDescription>Currency is Naira. Business days and alerts follow this time zone.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          <div className="flex flex-col gap-1">
            <Label htmlFor="pol-tz" className="text-xs">Time zone</Label>
            <Input id="pol-tz" value={policy.timezone} onChange={(e) => setPolicy({ ...policy, timezone: e.target.value })} />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="pol-mode" className="text-xs">Stock measurement</Label>
            <Select value={policy.measurementMode} onValueChange={(v) => setPolicy({ ...policy, measurementMode: v as Policy["measurementMode"] })}>
              <SelectTrigger id="pol-mode"><SelectValue /></SelectTrigger>
              <SelectContent>
                {Object.entries(MODES).map(([k, label]) => (
                  <SelectItem key={k} value={k}>{label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">
              The dip-vs-meter evidence, and modes for single stations, are under{" "}
              <a href="/admin/station/measurement-mode" className="text-primary underline-offset-2 hover:underline">Station Days → Dip vs meter</a>.
            </p>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Tolerances</CardTitle>
          <CardDescription>Differences inside these limits are treated as normal; beyond them they are flagged.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-5">
          <div>
            <p className="mb-2 text-sm font-medium">Transit loss, % of litres loaded</p>
            <div className="flex flex-wrap gap-4">
              {PRODUCTS.map((p) => (
                <Num key={p} id={`tl-${p}`} label={p} suffix="%" value={policy.tolerances.transitLossPct[p]} onChange={(v) => tol("transitLossPct", p, v)} />
              ))}
            </div>
          </div>
          <div>
            <p className="mb-2 text-sm font-medium">Tank stock variance per day, %</p>
            <div className="flex flex-wrap gap-4">
              {PRODUCTS.map((p) => (
                <Num key={p} id={`sv-${p}`} label={p} suffix="%" value={policy.tolerances.stockVariancePct[p]} onChange={(v) => tol("stockVariancePct", p, v)} />
              ))}
            </div>
          </div>
          <Num id="cash-short" label="Cash short per shift" step="100" suffix="₦" value={policy.tolerances.cashShort}
            onChange={(v) => setPolicy({ ...policy, tolerances: { ...policy.tolerances, cashShort: v } })} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Controls</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-5">
          <Num id="exp-approval" label="Expenses from this amount need the owner's approval" step="1000" suffix="₦" value={policy.approvals.expenseAmount}
            onChange={(v) => setPolicy({ ...policy, approvals: { ...policy.approvals, expenseAmount: v } })} />
          <Num id="driver-cash-approval" label="Driver cash settlements and write-offs above this amount need a second person (0 = never)" step="1000" suffix="₦" value={policy.approvals.driverCashAmount}
            onChange={(v) => setPolicy({ ...policy, approvals: { ...policy.approvals, driverCashAmount: v } })} />
          <Num id="price-auto" label="Price changes larger than this need a second person's approval" step="1" suffix="%" value={policy.pricing.autoApprovePct}
            onChange={(v) => setPolicy({ ...policy, pricing: { ...policy.pricing, autoApprovePct: v } })} />
          <Num id="price-backdate" label="Price changes may be dated back at most (owners excepted)" step="1" suffix="hours" value={policy.pricing.backdateHours}
            onChange={(v) => setPolicy({ ...policy, pricing: { ...policy.pricing, backdateHours: v } })} />
          <Num id="lodge-days" label="Bank lodgements not confirmed after this many days are flagged" step="1" suffix="days" value={policy.cash.lodgementConfirmDays}
            onChange={(v) => setPolicy({ ...policy, cash: { lodgementConfirmDays: v } })} />
          <div className="flex flex-col gap-1">
            <Num id="fill-void" label="Client fill voids above this amount need a second person (owners excepted; 0 = never)" step="10000" suffix="₦" value={policy.fills.voidSecondPersonAmount}
              onChange={(v) => setPolicy({ ...policy, fills: { ...policy.fills, voidSecondPersonAmount: v } })} />
            <p className="text-xs text-muted-foreground">Only the owner can void a fill once its station day has been submitted.</p>
          </div>
          <div className="flex flex-col gap-1">
            <Num id="offline-hours" label="Offline allowances for prepaid clients last this many hours on a station device" step="1" suffix="hours" value={policy.fills.offlineAllowanceHours ?? 6}
              onChange={(v) => setPolicy({ ...policy, fills: { ...policy.fills, offlineAllowanceHours: v } })} />
            <p className="text-xs text-muted-foreground">1 to 24 hours. A fill captured after its allowance expired is still recorded and charged, and raises an offline client fill exception.</p>
          </div>
          <div className="flex items-start gap-3">
            <Switch id="doc-block" checked={policy.documents.blockDispatchOnExpired}
              onCheckedChange={(v) => setPolicy({ ...policy, documents: { blockDispatchOnExpired: v } })} />
            <div>
              <Label htmlFor="doc-block">Block dispatch when documents have expired</Label>
              <p className="text-xs text-muted-foreground">Driver&apos;s licence, insurance and road-worthiness. When off, expiry alerts still go out.</p>
            </div>
          </div>
          <div className="flex items-start gap-3">
            <Switch id="owner-self" checked={policy.approvals.ownerMaySelfApprove}
              onCheckedChange={(v) => setPolicy({ ...policy, approvals: { ...policy.approvals, ownerMaySelfApprove: v } })} />
            <div>
              <Label htmlFor="owner-self">The owner may approve expenses and payments they recorded</Label>
              <p className="text-xs text-muted-foreground">Turn off once someone else can approve, so every entry is checked by a second person. Per-user approval limits are set on each user&apos;s page.</p>
            </div>
          </div>
          <div className="flex items-start gap-3">
            <Switch id="vat-credit" checked={policy.invoicing?.reverseVatOnWriteOff ?? false}
              onCheckedChange={(v) => setPolicy({ ...policy, invoicing: { reverseVatOnWriteOff: v } })} />
            <div>
              <Label htmlFor="vat-credit">Take VAT off VAT output when a client invoice is written off</Label>
              <p className="text-xs text-muted-foreground">Leave off until your accountant confirms bad-debt VAT relief applies. When off, the VAT share of a write-off stays owed to NRS and is booked to bad debts. Credit notes always take their VAT off VAT output.</p>
            </div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Pump litre tests</CardTitle>
          <CardDescription>
            Check these against the current NMDPRA and Weights and Measures rules for your stations. A change applies to tests recorded from now; past results keep the limits they were judged by.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-4">
          <Num id="lt-tol" label="Allowed deviation (±)" step="0.05" suffix="%" value={policy.litreTests.tolerancePct}
            onChange={(v) => setPolicy({ ...policy, litreTests: { ...policy.litreTests, tolerancePct: v } })} />
          <Num id="lt-test" label="Litre test every" step="1" suffix="days" value={policy.litreTests.testIntervalDays}
            onChange={(v) => setPolicy({ ...policy, litreTests: { ...policy.litreTests, testIntervalDays: v } })} />
          <Num id="lt-cal" label="Calibration every" step="1" suffix="days" value={policy.litreTests.calibrationIntervalDays}
            onChange={(v) => setPolicy({ ...policy, litreTests: { ...policy.litreTests, calibrationIntervalDays: v } })} />
        </CardContent>
      </Card>

      <div className="flex flex-wrap items-end gap-3">
        <div className="flex flex-col gap-1">
          <Label htmlFor="pol-note" className="text-xs">Reason for the change (optional)</Label>
          <Input id="pol-note" className="w-72" value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} />
        </div>
        <Button onClick={() => void save()} disabled={saving}>{saving ? "Saving…" : "Save policies"}</Button>
      </div>
      {status ? (
        <p role="status" className={status.ok ? "text-sm text-muted-foreground" : "text-sm text-destructive"}>{status.text}</p>
      ) : null}

      {history.length ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">History</CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="divide-y divide-border text-sm">
              {history.map((h) => (
                <li key={h.version} className="flex flex-wrap justify-between gap-2 py-2">
                  <span>
                    Version {h.version}
                    {h.note ? <span className="text-muted-foreground">: {h.note}</span> : null}
                  </span>
                  <span className="text-muted-foreground">
                    {h.by} · {new Date(h.effectiveFrom).toLocaleString("en-NG", { dateStyle: "medium", timeStyle: "short" })}
                  </span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      ) : (
        <p className="text-sm text-muted-foreground">You are on the default policies. Saving creates version 1.</p>
      )}
    </div>
  );
}
