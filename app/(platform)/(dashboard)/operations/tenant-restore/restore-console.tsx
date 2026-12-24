"use client";

import { useMemo, useState } from "react";
import { toast } from "sonner";
import { apiPost } from "@/lib/client/api";
import { useConfirm } from "@/components/ds/confirm-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

type Target = { id: string; name: string; slug: string; status: string };
type TableRow = { table: string; inBackup: number; inLive: number; missingInLive: number; sampleMissingIds: string[]; truncated: boolean };
type Preview = { tenantId: string; checkedAt: string; tables: TableRow[]; skipped: string[] };
type CopyResult = { table: string; requested: number; foundInBackup: number; inserted: number; insertedIds: string[]; dryRun: boolean };

/** OPS-008: preview → choose rows → dry run → reason + typed slug → copy. */
export function TenantRestoreConsole({ tenant, maxIds }: { tenant: Target; maxIds: number }) {
  const [confirm, confirmDialog] = useConfirm();
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  const [table, setTable] = useState<TableRow | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [extra, setExtra] = useState("");
  const [dry, setDry] = useState<{ signature: string; result: CopyResult } | null>(null);
  const [reason, setReason] = useState("");
  const [typed, setTyped] = useState("");
  const [done, setDone] = useState<CopyResult | null>(null);

  const ids = useMemo(() => {
    const fromText = extra.split(/[\s,]+/).map((s) => s.trim()).filter(Boolean);
    return [...new Set([...picked, ...fromText])];
  }, [picked, extra]);
  const signature = `${table?.table ?? ""}|${[...ids].sort().join(",")}`;
  const dryCurrent = dry && dry.signature === signature ? dry.result : null;

  async function runPreview() {
    setBusy(true);
    const r = await apiPost<Preview>("/api/platform/operations/tenant-restore/preview", { tenantId: tenant.id });
    setBusy(false);
    if (r.error) return void toast.error(r.error.message);
    setPreview(r.data);
    setTable(null);
    setPicked(new Set());
    setExtra("");
    setDry(null);
  }

  function choose(t: TableRow) {
    setTable(t);
    setPicked(new Set(t.sampleMissingIds));
    setExtra("");
    setDry(null);
    setDone(null);
  }

  async function runDry() {
    if (!table || ids.length === 0) return;
    if (ids.length > maxIds) return void toast.error(`Pick at most ${maxIds} rows at a time.`);
    setBusy(true);
    const r = await apiPost<CopyResult>("/api/platform/operations/tenant-restore/copy", { tenantId: tenant.id, table: table.table, ids, dryRun: true });
    setBusy(false);
    if (r.error) return void toast.error(r.error.message);
    setDry({ signature, result: r.data! });
  }

  const slugOk = typed.trim().toLowerCase() === tenant.slug;
  const reasonOk = reason.trim().length >= 5;
  const canCopy = !!dryCurrent && dryCurrent.inserted > 0 && slugOk && reasonOk && !busy;

  async function runCopy() {
    if (!dryCurrent || !table) return;
    const n = dryCurrent.inserted;
    const ok = await confirm({
      title: `Copy ${n} row${n === 1 ? "" : "s"} of ${table.table} back into ${tenant.name}?`,
      description: "The rows are written to the live database now. Rows the workspace still has are left alone. This is recorded in the audit log and can't be undone from here.",
      confirmLabel: "Copy rows",
      destructive: true,
    });
    if (!ok) return;
    setBusy(true);
    const r = await apiPost<CopyResult>("/api/platform/operations/tenant-restore/copy", {
      tenantId: tenant.id,
      table: table.table,
      ids: dryCurrent.insertedIds,
      reason: reason.trim(),
      confirm: typed.trim(),
    });
    setBusy(false);
    if (r.error) return void toast.error(r.error.message);
    setDone(r.data);
    toast.success(`Copied ${r.data!.inserted} row${r.data!.inserted === 1 ? "" : "s"} of ${r.data!.table}.`);
    setReason("");
    setTyped("");
    setDry(null);
    await runPreview();
  }

  const withMissing = preview?.tables.filter((t) => t.missingInLive > 0) ?? [];

  return (
    <div className="space-y-6">
      {confirmDialog}
      <Card>
        <CardHeader>
          <CardTitle>1. Dry run: what the backup has that live lost</CardTitle>
          <CardDescription>Reads both databases, writes nothing. Copy parent tables (stations, tanks) before their children (dips, sales logs).</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <Button onClick={() => void runPreview()} disabled={busy}>
            {busy && !preview ? "Checking…" : preview ? "Run again" : "Run dry run"}
          </Button>
          {preview ? (
            <>
              <p className="text-xs text-muted-foreground">
                Checked {new Date(preview.checkedAt).toLocaleString()}. {withMissing.length} table{withMissing.length === 1 ? "" : "s"} with rows live no longer has.
                {preview.skipped.length ? ` Skipped (not in live or not restorable): ${preview.skipped.join(", ")}.` : ""}
              </p>
              {preview.tables.length === 0 ? (
                <p className="text-sm text-muted-foreground">The backup holds no rows for this workspace.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead className="text-left text-muted-foreground">
                      <tr>
                        <th className="py-2 pr-3 font-medium">Table</th>
                        <th className="py-2 pr-3 text-right font-medium">In backup</th>
                        <th className="py-2 pr-3 text-right font-medium">In live</th>
                        <th className="py-2 pr-3 text-right font-medium">Missing in live</th>
                        <th className="py-2" />
                      </tr>
                    </thead>
                    <tbody>
                      {preview.tables.map((t) => (
                        <tr key={t.table} className="border-t">
                          <td className="py-2 pr-3 font-mono text-xs">{t.table}</td>
                          <td className="py-2 pr-3 text-right tabular-nums">{t.inBackup}</td>
                          <td className="py-2 pr-3 text-right tabular-nums">{t.inLive}</td>
                          <td className="py-2 pr-3 text-right tabular-nums">
                            {t.missingInLive}
                            {t.truncated ? <Badge variant="outline" className="ml-2">first ids only</Badge> : null}
                          </td>
                          <td className="py-2 text-right">
                            {t.missingInLive > 0 ? (
                              <Button size="sm" variant={table?.table === t.table ? "secondary" : "outline"} onClick={() => choose(t)}>
                                Choose rows
                              </Button>
                            ) : null}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          ) : null}
        </CardContent>
      </Card>

      {table ? (
        <Card>
          <CardHeader>
            <CardTitle>2. Rows of {table.table}</CardTitle>
            <CardDescription>
              {table.missingInLive} missing in live; the first {table.sampleMissingIds.length} are listed. Paste other ids below (one per line, at most {maxIds} at a time).
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="ghost" onClick={() => setPicked(new Set(table.sampleMissingIds))}>
                Select all listed
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setPicked(new Set())}>
                Clear
              </Button>
            </div>
            <ul className="grid max-h-64 gap-1 overflow-y-auto rounded border p-2 font-mono text-xs sm:grid-cols-2">
              {table.sampleMissingIds.map((id) => (
                <li key={id}>
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={picked.has(id)}
                      onChange={(e) => {
                        const next = new Set(picked);
                        if (e.target.checked) next.add(id);
                        else next.delete(id);
                        setPicked(next);
                      }}
                    />
                    {id}
                  </label>
                </li>
              ))}
            </ul>
            <div className="flex flex-col gap-1">
              <Label htmlFor="restore-extra-ids">More ids</Label>
              <Textarea id="restore-extra-ids" rows={3} value={extra} onChange={(e) => setExtra(e.target.value)} className="font-mono text-xs" />
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <Button variant="outline" onClick={() => void runDry()} disabled={busy || ids.length === 0}>
                Dry run {ids.length} row{ids.length === 1 ? "" : "s"}
              </Button>
              {dryCurrent ? (
                <span className="text-sm">
                  The backup has {dryCurrent.foundInBackup} of {dryCurrent.requested}; <span className="font-medium">{dryCurrent.inserted}</span> would be copied (the rest live still has).
                </span>
              ) : dry ? (
                <span className="text-sm text-muted-foreground">The selection changed: run the dry run again.</span>
              ) : null}
            </div>
          </CardContent>
        </Card>
      ) : null}

      {table && dryCurrent && dryCurrent.inserted > 0 ? (
        <Card>
          <CardHeader>
            <CardTitle>3. Copy into live</CardTitle>
            <CardDescription>Copies exactly the {dryCurrent.inserted} rows from the dry run.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex flex-col gap-1">
              <Label htmlFor="restore-reason">Reason (audited)</Label>
              <Textarea id="restore-reason" rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Ticket 1234: owner deleted the Kano station by mistake" />
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="restore-confirm">
                Type <span className="font-mono">{tenant.slug}</span> to confirm
              </Label>
              <Input id="restore-confirm" value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" className="w-72" />
            </div>
            <Button variant="destructive" onClick={() => void runCopy()} disabled={!canCopy}>
              {busy ? "Working…" : `Copy ${dryCurrent.inserted} row${dryCurrent.inserted === 1 ? "" : "s"}`}
            </Button>
          </CardContent>
        </Card>
      ) : null}

      {done ? (
        <p className="text-sm">
          Last copy: {done.inserted} of {done.requested} rows of <span className="font-mono">{done.table}</span> written.
          {done.inserted < done.foundInBackup ? " Some rows were skipped because live already had them (by id or another unique key)." : ""}
        </p>
      ) : null}
    </div>
  );
}
