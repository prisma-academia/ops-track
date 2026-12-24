"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { apiPost } from "@/lib/client/api";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";

/** `datetime-local` value (browser time) for an ISO instant. */
function toLocalInput(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

const CHECKS = [
  { key: "migrateStatusOk", label: "prisma migrate status: up to date, nothing failed" },
  { key: "smokeOk", label: "Smoke checks passed (app starts against it, sign-in, one tenant dashboard loads)" },
  { key: "rowCountsOk", label: "Row counts of the key tables match production" },
] as const;
type CheckKey = (typeof CHECKS)[number]["key"];

/** OPS-008: record a restore drill. RTO = finish − start, worked out on the server. */
export function DrillForm({ suggestedKey, suggestedTakenAt }: { suggestedKey: string; suggestedTakenAt: string | null }) {
  const router = useRouter();
  const [form, setForm] = useState({
    environment: "production" as "production" | "staging",
    backupKey: suggestedKey,
    backupTakenAt: toLocalInput(suggestedTakenAt),
    startedAt: "",
    finishedAt: "",
    notes: "",
  });
  const [checks, setChecks] = useState<Record<CheckKey, boolean>>({ migrateStatusOk: false, smokeOk: false, rowCountsOk: false });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setSaved(null);
    const res = await apiPost<{ drill: { rtoMinutes: number; passed: boolean } }>("/api/platform/backups/drills", {
      environment: form.environment,
      backupKey: form.backupKey,
      backupTakenAt: form.backupTakenAt ? new Date(form.backupTakenAt).toISOString() : null,
      startedAt: new Date(form.startedAt).toISOString(),
      finishedAt: new Date(form.finishedAt).toISOString(),
      ...checks,
      notes: form.notes || null,
    });
    setBusy(false);
    if (res.error || !res.data) return setError(res.error?.message ?? "Could not record the drill.");
    setSaved(`Recorded: ${res.data.drill.passed ? "passed" : "failed"}, restored in ${res.data.drill.rtoMinutes} min.`);
    setForm((f) => ({ ...f, startedAt: "", finishedAt: "", notes: "" }));
    setChecks({ migrateStatusOk: false, smokeOk: false, rowCountsOk: false });
    router.refresh();
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Record a restore drill</CardTitle>
      </CardHeader>
      <CardContent>
        <form onSubmit={submit} className="grid gap-4 md:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="drill-env">Whose backup</Label>
            <Select value={form.environment} onValueChange={(v) => setForm({ ...form, environment: v as "production" | "staging" })}>
              <SelectTrigger id="drill-env">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="production">Production</SelectItem>
                <SelectItem value="staging">Staging</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="drill-key">Backup file restored</Label>
            <Input id="drill-key" value={form.backupKey} onChange={(e) => setForm({ ...form, backupKey: e.target.value })} required maxLength={500} className="font-mono text-xs" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="drill-taken">Backup taken at</Label>
            <Input id="drill-taken" type="datetime-local" value={form.backupTakenAt} onChange={(e) => setForm({ ...form, backupTakenAt: e.target.value })} />
          </div>
          <div className="hidden md:block" />
          <div className="space-y-1.5">
            <Label htmlFor="drill-start">Restore started (download began)</Label>
            <Input id="drill-start" type="datetime-local" value={form.startedAt} onChange={(e) => setForm({ ...form, startedAt: e.target.value })} required />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="drill-finish">Restore finished (all checks done)</Label>
            <Input id="drill-finish" type="datetime-local" value={form.finishedAt} onChange={(e) => setForm({ ...form, finishedAt: e.target.value })} required />
          </div>
          <fieldset className="space-y-2 md:col-span-2">
            <legend className="mb-1 text-sm font-medium">Checks on the restored copy</legend>
            {CHECKS.map((c) => (
              <div key={c.key} className="flex items-center gap-2">
                <Checkbox id={`drill-${c.key}`} checked={checks[c.key]} onCheckedChange={(v) => setChecks({ ...checks, [c.key]: v === true })} />
                <Label htmlFor={`drill-${c.key}`} className="font-normal">{c.label}</Label>
              </div>
            ))}
            <p className="text-xs text-muted-foreground">Leave a box unticked if that check failed: the drill is then recorded as failed.</p>
          </fieldset>
          <div className="space-y-1.5 md:col-span-2">
            <Label htmlFor="drill-notes">Notes (what slowed you down, what to fix)</Label>
            <Textarea id="drill-notes" rows={3} maxLength={2000} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
          </div>
          {error && <p role="alert" className="text-sm text-destructive md:col-span-2">{error}</p>}
          {saved && <p role="status" className="text-sm md:col-span-2">{saved}</p>}
          <div className="md:col-span-2">
            <Button type="submit" disabled={busy}>{busy ? "Saving…" : "Record drill"}</Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
