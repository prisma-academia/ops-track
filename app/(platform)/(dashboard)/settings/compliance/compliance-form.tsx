"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { apiPut } from "@/lib/client/api";
import { useConfirm } from "@/components/ds/confirm-dialog";
import { Card } from "@/components/shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { EINVOICE_MODE_LABELS, EINVOICE_MODES, type ComplianceSettings, type ComplianceSettingsView, type EInvoiceMode } from "@/lib/platform/settings-compliance-shared";

type Workspace = { id: string; name: string; slug: string };

function strip(v: ComplianceSettingsView): ComplianceSettings {
  return {
    retention: v.retention,
    hardDelete: v.hardDelete,
    dsrKeepsBuyerTaxIdentity: v.dsrKeepsBuyerTaxIdentity,
    legalGraceDays: v.legalGraceDays,
    shareLinkDays: v.shareLinkDays,
    eInvoicing: v.eInvoicing,
    bankMatchThreshold: v.bankMatchThreshold,
  };
}

function Num({ id, label, help, value, onChange, suffix, min, max, disabled }: { id: string; label: string; help?: string; value: number; onChange: (v: number) => void; suffix?: string; min: number; max: number; disabled: boolean }) {
  return (
    <div className="flex flex-col gap-1">
      <Label htmlFor={id}>{label}</Label>
      <div className="flex items-center gap-2">
        <Input id={id} type="number" inputMode="numeric" min={min} max={max} step={1} className="w-28" disabled={disabled} value={Number.isFinite(value) ? value : ""}
          onChange={(e) => onChange(e.target.value === "" ? 0 : Math.trunc(Number(e.target.value)))} />
        {suffix ? <span className="text-sm text-muted-foreground">{suffix}</span> : null}
      </div>
      {help ? <p className="text-xs text-muted-foreground">{help}</p> : null}
    </div>
  );
}

export function ComplianceForm({ initial, workspaces, canEdit }: { initial: ComplianceSettingsView; workspaces: Workspace[]; canEdit: boolean }) {
  const router = useRouter();
  const [confirm, confirmDialog] = useConfirm();
  const [s, setS] = useState<ComplianceSettings>(() => strip(initial));
  const [view, setView] = useState<ComplianceSettingsView>(initial);
  const [filter, setFilter] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const disabled = !canEdit || pending;

  const names = useMemo(() => new Map(workspaces.map((w) => [w.id, w])), [workspaces]);
  const shown = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return (q ? workspaces.filter((w) => w.name.toLowerCase().includes(q) || w.slug.toLowerCase().includes(q)) : workspaces).slice(0, 50);
  }, [filter, workspaces]);

  const toggleWorkspace = (id: string, on: boolean) =>
    setS((x) => ({ ...x, eInvoicing: { ...x.eInvoicing, productionTenantIds: on ? [...new Set([...x.eInvoicing.productionTenantIds, id])] : x.eInvoicing.productionTenantIds.filter((t) => t !== id) } }));

  async function save() {
    setError(null);
    setInfo(null);
    const before = strip(view);
    const warnings: string[] = [];
    if (s.hardDelete.enabled && !before.hardDelete.enabled) warnings.push("Workspaces past their 30-day cooling-off will be deleted for good by the daily job.");
    if (s.retention.auditLogYears > 0 && s.retention.auditLogYears !== before.retention.auditLogYears) warnings.push(`Audit log rows older than ${s.retention.auditLogYears} years will be removed by the daily job. They are not archived first.`);
    if (s.eInvoicing.mode === "production" && before.eInvoicing.mode !== "production") warnings.push("Listed workspaces will send invoices to NRS through the live provider.");
    if (!s.dsrKeepsBuyerTaxIdentity && before.dsrKeepsBuyerTaxIdentity) warnings.push("Data request erasures will also blank customer companies' business name, RC number and TIN.");
    if (warnings.length) {
      const ok = await confirm({
        title: "Save these compliance settings?",
        description: (
          <ul className="list-disc space-y-1 pl-5">
            {warnings.map((w) => <li key={w}>{w}</li>)}
          </ul>
        ),
        confirmLabel: "Save settings",
        destructive: true,
      });
      if (!ok) return;
    }
    setPending(true);
    const res = await apiPut<ComplianceSettingsView>("/api/platform/settings/compliance", s);
    setPending(false);
    // step_up_required opens the two-step prompt; save again after.
    if (res.error) return setError(res.error.code === "step_up_required" ? "Enter your two-step code, then save again." : res.error.message);
    if (res.data) {
      setView(res.data);
      setS(strip(res.data));
    }
    setInfo("Compliance settings saved.");
    router.refresh();
  }

  return (
    <div className="space-y-6">
      {confirmDialog}

      <Card className="p-6 space-y-4">
        <h2 className="text-sm font-semibold">Record retention</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <Num id="cmp-record-years" label="Invoices and ledger" suffix="years (6 to 20)" min={6} max={20} disabled={disabled} value={s.retention.recordYears}
            help="How long invoices kept after a workspace is deleted stay, counted from the end of their period. Changes apply to workspaces deleted from now."
            onChange={(v) => setS({ ...s, retention: { ...s.retention, recordYears: v } })} />
          <Num id="cmp-audit-years" label="Audit log" suffix="years (0 = keep for ever)" min={0} max={20} disabled={disabled} value={s.retention.auditLogYears}
            help="Older audit rows are removed by the daily retention job. At least 2 years; there is no cold archive yet, so leave 0 until there is."
            onChange={(v) => setS({ ...s, retention: { ...s.retention, auditLogYears: v } })} />
        </div>
      </Card>

      <Card className="p-6 space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-sm font-semibold">Permanent deletion of closed workspaces</h2>
          <Badge variant={view.hardDeleteActive ? "destructive" : "outline"}>{view.hardDeleteActive ? "running" : "off"}</Badge>
        </div>
        <p className="text-sm text-muted-foreground">
          Switch on only once counsel has confirmed the retention rules and a backup restore drill has passed. Both dates are required. Until then workspaces wait in Pending deletion and can still be restored.
        </p>
        {view.hardDeleteEnv ? (
          <p role="alert" className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
            The server setting TENANT_HARD_DELETE={view.hardDeleteEnv} overrides this switch: deletion is {view.hardDeleteEnv === "on" ? "on" : "off"} whatever is saved here. Remove that setting to let this page decide.
          </p>
        ) : null}
        <div className="flex items-start gap-3">
          <Switch id="cmp-hard-delete" checked={s.hardDelete.enabled} disabled={disabled} onCheckedChange={(v) => setS({ ...s, hardDelete: { ...s.hardDelete, enabled: v } })} />
          <Label htmlFor="cmp-hard-delete">Delete workspaces for good once their cooling-off has ended</Label>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="flex flex-col gap-1">
            <Label htmlFor="cmp-counsel">Counsel confirmed the retention rules on</Label>
            <Input id="cmp-counsel" type="date" className="w-48" disabled={disabled} value={s.hardDelete.counselConfirmedOn ?? ""}
              onChange={(e) => setS({ ...s, hardDelete: { ...s.hardDelete, counselConfirmedOn: e.target.value || null } })} />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="cmp-drill">Last restore drill passed on</Label>
            <Input id="cmp-drill" type="date" className="w-48" disabled={disabled} value={s.hardDelete.restoreDrillOn ?? ""}
              onChange={(e) => setS({ ...s, hardDelete: { ...s.hardDelete, restoreDrillOn: e.target.value || null } })} />
          </div>
        </div>
      </Card>

      <Card className="p-6 space-y-4">
        <h2 className="text-sm font-semibold">Data requests and legal documents</h2>
        <div className="flex items-start gap-3">
          <Switch id="cmp-dsr-buyer" checked={s.dsrKeepsBuyerTaxIdentity} disabled={disabled} onCheckedChange={(v) => setS({ ...s, dsrKeepsBuyerTaxIdentity: v })} />
          <div>
            <Label htmlFor="cmp-dsr-buyer">Erasing a customer keeps the company&apos;s business name, RC number and TIN</Label>
            <p className="text-xs text-muted-foreground">They appear on invoices the tax rules make us keep. Turn off only if counsel says they must be blanked too. Names, e-mails and phones are always blanked.</p>
          </div>
        </div>
        <Num id="cmp-legal-grace" label="Grace period for new legal documents" suffix="days" min={0} max={180} disabled={disabled} value={s.legalGraceDays}
          help="After a new terms, privacy or DPA version takes effect, owners see a banner for this many days; then billing and settings open only once they accept."
          onChange={(v) => setS({ ...s, legalGraceDays: v })} />
        <Num id="cmp-link-days" label="Export and shared document links work for" suffix="days (1 to 30)" min={1} max={30} disabled={disabled} value={s.shareLinkDays}
          help="Anyone with the link can open it without signing in until it ends. Applies to links made from now."
          onChange={(v) => setS({ ...s, shareLinkDays: v })} />
      </Card>

      <Card className="p-6 space-y-4">
        <h2 className="text-sm font-semibold">NRS e-invoicing</h2>
        <div className="flex flex-col gap-1">
          <Label htmlFor="cmp-einvoice-mode">Mode</Label>
          <Select value={s.eInvoicing.mode} disabled={disabled} onValueChange={(v) => setS({ ...s, eInvoicing: { ...s.eInvoicing, mode: v as EInvoiceMode } })}>
            <SelectTrigger id="cmp-einvoice-mode" className="w-full max-w-xl"><SelectValue /></SelectTrigger>
            <SelectContent>
              {EINVOICE_MODES.map((m) => <SelectItem key={m} value={m}>{EINVOICE_MODE_LABELS[m]}</SelectItem>)}
            </SelectContent>
          </Select>
          <p className="text-xs text-muted-foreground">Keep sandbox until a licensed provider is contracted. Each workspace still switches e-invoicing on in its own Tax settings.</p>
        </div>
        <div className="space-y-2">
          <p className="text-sm font-medium">Workspaces allowed on the live provider ({s.eInvoicing.productionTenantIds.length})</p>
          {s.eInvoicing.productionTenantIds.length ? (
            <ul className="flex flex-wrap gap-2 text-sm">
              {s.eInvoicing.productionTenantIds.map((id) => (
                <li key={id}>
                  <Badge variant="outline">{names.get(id)?.name ?? id}</Badge>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-xs text-muted-foreground">None yet. Used only in production mode.</p>
          )}
          <Input aria-label="Find a workspace" placeholder="Find a workspace by name or slug" className="max-w-sm" disabled={disabled} value={filter} onChange={(e) => setFilter(e.target.value)} />
          <ul className="max-h-60 divide-y divide-border overflow-y-auto rounded-md border border-border text-sm">
            {shown.map((w) => {
              const on = s.eInvoicing.productionTenantIds.includes(w.id);
              return (
                <li key={w.id} className="flex items-center justify-between gap-2 px-3 py-2">
                  <span>
                    {w.name} <span className="text-xs text-muted-foreground">{w.slug}</span>
                  </span>
                  <Switch aria-label={`Allow ${w.name} on the live provider`} checked={on} disabled={disabled} onCheckedChange={(v) => toggleWorkspace(w.id, v)} />
                </li>
              );
            })}
            {!shown.length ? <li className="px-3 py-2 text-muted-foreground">No workspace matches.</li> : null}
          </ul>
        </div>
      </Card>

      <Card className="p-6 space-y-4">
        <h2 className="text-sm font-semibold">Bank reconciliation</h2>
        <Num id="cmp-bank-threshold" label="Apply confident matches from" suffix="% confidence (50 to 100)" min={50} max={100} disabled={disabled} value={s.bankMatchThreshold}
          help="'Apply confident matches' applies a suggestion without a second look only at or above this score, and only when no close second exists."
          onChange={(v) => setS({ ...s, bankMatchThreshold: v })} />
      </Card>

      {canEdit ? (
        <div className="flex flex-wrap items-center gap-3">
          <Button onClick={() => void save()} disabled={pending}>{pending ? "Saving…" : "Save compliance settings"}</Button>
          <span className="text-xs text-muted-foreground">Owners only, with a fresh two-step code.</span>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">Only an owner can change these.</p>
      )}
      {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
      {info ? <p role="status" className="text-sm text-emerald-700">{info}</p> : null}
    </div>
  );
}
