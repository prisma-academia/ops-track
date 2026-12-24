"use client";

import { useEffect, useState } from "react";
import { apiGet, apiPut } from "@/lib/client/api";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";

/**
 * Owner request 2026-12-24: the workspace's compliance settings in one tab.
 * They are fields of the operating policy (TEN-003), saved as a new dated
 * version like the other policies, so past days keep the rules they had:
 *   - VAT on write-offs (Q2 / R2-1; the accountant confirms first),
 *   - pump litre-test limits (Q27; checked against NMDPRA rules),
 *   - second-person amounts for fill voids (Q8) and driver cash (Q12),
 *   - how long an offline pump allowance lasts (COM-005).
 * Values set by the platform (legal grace, link lifetime, NRS e-invoicing)
 * are shown read-only.
 */

type Policy = Record<string, unknown> & {
  approvals: { expenseAmount: number; ownerMaySelfApprove: boolean; driverCashAmount: number };
  invoicing?: { reverseVatOnWriteOff: boolean };
  fills: { voidSecondPersonAmount: number; offlineAllowanceHours?: number };
  litreTests: { tolerancePct: number; testIntervalDays: number; calibrationIntervalDays: number };
};
type Loaded = { current: Policy & { version: number } };

export type PlatformCompliance = {
  legalGraceDays: number;
  shareLinkDays: number;
  /** Q15: what the platform allows this workspace for NRS e-invoicing. */
  eInvoiceAccess: "off" | "test" | "live";
};

const EINVOICE_ACCESS: Record<PlatformCompliance["eInvoiceAccess"], string> = {
  off: "Switched off on the platform for now",
  test: "Test connection only (no invoice reaches NRS yet)",
  live: "Live provider allowed for this workspace",
};

function Num({ id, label, value, onChange, step = "1", suffix, min = 0 }: { id: string; label: string; value: number; onChange: (v: number) => void; step?: string; suffix?: string; min?: number }) {
  return (
    <div className="flex flex-col gap-1">
      <Label htmlFor={id} className="text-xs">
        {label}
      </Label>
      <div className="flex items-center gap-1">
        <Input id={id} type="number" min={min} step={step} inputMode="decimal" className="w-28" value={Number.isFinite(value) ? value : ""}
          onChange={(e) => onChange(e.target.value === "" ? 0 : Number(e.target.value))} />
        {suffix ? <span className="text-sm text-muted-foreground">{suffix}</span> : null}
      </div>
    </div>
  );
}

export function ComplianceSettings({ platform }: { platform: PlatformCompliance }) {
  const [policy, setPolicy] = useState<Policy | null>(null);
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);

  function apply(res: { data: Loaded | null; error: { message: string } | null }) {
    if (res.data) {
      const { version: _v, ...current } = res.data.current;
      void _v;
      setPolicy(current as Policy);
    } else setStatus({ ok: false, text: res.error?.message ?? "Couldn't load the settings." });
  }
  useEffect(() => {
    let live = true;
    void apiGet<Loaded>("/api/tenant/policy").then((res) => {
      if (live) apply(res);
    });
    return () => {
      live = false;
    };
  }, []);

  async function save() {
    if (!policy) return;
    setSaving(true);
    setStatus(null);
    const res = await apiPut<{ version: number }>("/api/tenant/policy", { policy, note: note || null });
    setSaving(false);
    // step_up_required (second-person amounts are approval limits) opens the code prompt; save again after.
    if (res.error) return setStatus({ ok: false, text: res.error.message });
    setNote("");
    setStatus({ ok: true, text: `Saved as policy version ${res.data?.version}. It applies from now; past days keep the rules they had.` });
    apply(await apiGet<Loaded>("/api/tenant/policy"));
  }

  if (!policy) return <p className="text-sm text-muted-foreground">{status?.text ?? "Loading…"}</p>;
  const lt = policy.litreTests;
  const ttl = policy.fills.offlineAllowanceHours ?? 6;

  return (
    <div className="flex flex-col gap-6">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">VAT on written-off invoices</CardTitle>
          <CardDescription>Ask your accountant before switching this on. Credit notes always take their VAT off VAT output.</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="flex items-start gap-3">
            <Switch id="cmp-vat-writeoff" checked={policy.invoicing?.reverseVatOnWriteOff ?? false}
              onCheckedChange={(v) => setPolicy({ ...policy, invoicing: { reverseVatOnWriteOff: v } })} />
            <div>
              <Label htmlFor="cmp-vat-writeoff">Take VAT off VAT output when a client invoice is written off</Label>
              <p className="text-xs text-muted-foreground">
                Leave off until your accountant confirms bad-debt VAT relief applies. When off, the VAT share of a write-off stays owed to NRS and is booked to bad debts.
              </p>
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
          <Num id="cmp-lt-tol" label="Allowed deviation (±)" step="0.05" suffix="%" value={lt.tolerancePct}
            onChange={(v) => setPolicy({ ...policy, litreTests: { ...lt, tolerancePct: v } })} />
          <Num id="cmp-lt-test" label="Litre test every" suffix="days" min={1} value={lt.testIntervalDays}
            onChange={(v) => setPolicy({ ...policy, litreTests: { ...lt, testIntervalDays: v } })} />
          <Num id="cmp-lt-cal" label="Calibration every" suffix="days" min={1} value={lt.calibrationIntervalDays}
            onChange={(v) => setPolicy({ ...policy, litreTests: { ...lt, calibrationIntervalDays: v } })} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Second person</CardTitle>
          <CardDescription>Above these amounts someone else must approve. Changing them asks for a fresh two-step code.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-5">
          <div className="flex flex-col gap-1">
            <Num id="cmp-fill-void" label="Client fill voids above this amount need a second person (owners excepted; 0 = never)" step="10000" suffix="₦" value={policy.fills.voidSecondPersonAmount}
              onChange={(v) => setPolicy({ ...policy, fills: { voidSecondPersonAmount: v } })} />
            <p className="text-xs text-muted-foreground">Only the owner can void a fill once its station day has been submitted.</p>
          </div>
          <Num id="cmp-driver-cash" label="Driver cash settlements and write-offs above this amount need a second person (0 = never)" step="1000" suffix="₦" value={policy.approvals.driverCashAmount}
            onChange={(v) => setPolicy({ ...policy, approvals: { ...policy.approvals, driverCashAmount: v } })} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Offline pump allowances</CardTitle>
          <CardDescription>
            Prepaid clients switched on for offline fuelling get an allowance per vehicle that a station phone keeps while it has signal. Shorter is safer; longer covers longer outages.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Num id="cmp-offline-ttl" label="An allowance can be used for" suffix="hours (1 to 24)" min={1} value={ttl}
            onChange={(v) => setPolicy({ ...policy, fills: { ...policy.fills, offlineAllowanceHours: v } })} />
        </CardContent>
      </Card>

      <div className="flex flex-wrap items-end gap-3">
        <div className="flex flex-col gap-1">
          <Label htmlFor="cmp-note" className="text-xs">Reason for the change (optional)</Label>
          <Input id="cmp-note" className="w-72" value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} />
        </div>
        <Button onClick={() => void save()} disabled={saving}>{saving ? "Saving…" : "Save compliance settings"}</Button>
      </div>
      {status ? (
        <p role="status" className={status.ok ? "text-sm text-muted-foreground" : "text-sm text-destructive"}>{status.text}</p>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Set by the platform</CardTitle>
          <CardDescription>These follow the platform&apos;s compliance settings and can&apos;t be changed here.</CardDescription>
        </CardHeader>
        <CardContent>
          <dl className="grid gap-3 text-sm sm:grid-cols-3">
            <div>
              <dt className="text-xs text-muted-foreground">New terms or privacy documents</dt>
              <dd>Accept within {platform.legalGraceDays} days, then billing and settings wait for you</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Export and shared document links</dt>
              <dd>Work for {platform.shareLinkDays} day{platform.shareLinkDays === 1 ? "" : "s"}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">NRS e-invoicing</dt>
              <dd>{EINVOICE_ACCESS[platform.eInvoiceAccess]}</dd>
            </div>
          </dl>
        </CardContent>
      </Card>
    </div>
  );
}
