"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { apiGet, apiPost } from "@/lib/client/api";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Textarea } from "@/components/ui/textarea";

/**
 * BIL-011: leaving without help (todov1/23 §3.4): the cancellation survey,
 * the full workspace export and "Delete my workspace".
 */

const CANCEL_REASONS = [
  { value: "too_expensive", label: "It costs too much" },
  { value: "missing_features", label: "Something I need is missing" },
  { value: "switching", label: "Moving to another system" },
  { value: "closing_business", label: "Closing or selling the business" },
  { value: "temporary", label: "Only pausing for a while" },
  { value: "other", label: "Something else" },
] as const;

const DELETE_REASONS = [
  { value: "closing_business", label: "Closing or selling the business" },
  { value: "switching", label: "Moving to another system" },
  { value: "too_expensive", label: "It costs too much" },
  { value: "missing_features", label: "Something I need is missing" },
  { value: "duplicate_workspace", label: "I made this workspace by mistake" },
  { value: "other", label: "Something else" },
] as const;

const day = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "-");

function ReasonPicker<T extends string>({ id, options, value, onChange }: { id: string; options: ReadonlyArray<{ value: T; label: string }>; value: T | ""; onChange: (v: T) => void }) {
  return (
    <RadioGroup value={value} onValueChange={(v) => onChange(v as T)} className="gap-2">
      {options.map((o) => (
        <div key={o.value} className="flex items-center gap-2">
          <RadioGroupItem id={`${id}-${o.value}`} value={o.value} />
          <Label htmlFor={`${id}-${o.value}`} className="font-normal">
            {o.label}
          </Label>
        </div>
      ))}
    </RadioGroup>
  );
}

/** The reason survey before cancelling (replaces the bare confirm). */
export function CancelSubscriptionDialog({ open, onOpenChange, periodEnd, onDone }: { open: boolean; onOpenChange: (v: boolean) => void; periodEnd: string | null; onDone: () => void }) {
  const [reason, setReason] = useState<(typeof CANCEL_REASONS)[number]["value"] | "">("");
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit() {
    if (!reason) return toast.error("Pick the reason that fits best.");
    setBusy(true);
    const r = await apiPost<{ status: string; effectiveAt: string | null }>("/api/tenant/billing/cancel", { reason, ...(comment.trim() ? { comment: comment.trim() } : {}) });
    setBusy(false);
    if (r.error) return toast.error(r.error.message);
    toast.success(r.data?.status === "ACTIVE" ? `Cancelled. Everything keeps working until ${day(r.data.effectiveAt)}.` : "Subscription cancelled.");
    onOpenChange(false);
    onDone();
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Cancel the subscription</DialogTitle>
          <DialogDescription>
            {periodEnd ? `A paid period runs to its end (${day(periodEnd)}).` : "Unpaid plans end now."} Your data stays available to export, and you can resubscribe at any time.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-2">
            <p className="text-sm font-medium">Why are you leaving?</p>
            <ReasonPicker id="cancel-reason" options={CANCEL_REASONS} value={reason} onChange={setReason} />
          </div>
          {reason === "temporary" && <p className="rounded-md bg-muted p-3 text-sm">Tip: if you cancel now, your data is kept and resubscribing brings everything back as it was.</p>}
          <div className="space-y-2">
            <Label htmlFor="cancel-comment">Anything we could do better? (optional)</Label>
            <Textarea id="cancel-comment" value={comment} onChange={(e) => setComment(e.target.value)} maxLength={1000} rows={3} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
            Keep my subscription
          </Button>
          <Button variant="destructive" onClick={submit} disabled={busy || !reason}>
            {busy ? "Cancelling…" : "Cancel subscription"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

type ExportRow = { id: string; status: "QUEUED" | "RUNNING" | "READY" | "FAILED" | "EXPIRED"; sizeBytes: number | null; requestedAt: string; completedAt: string | null; expiresAt: string | null; error: string | null; tables: number | null; rows: number | null };

const EXPORT_STATUS: Record<ExportRow["status"], string> = { QUEUED: "Waiting", RUNNING: "Preparing", READY: "Ready", FAILED: "Failed", EXPIRED: "Expired" };
const size = (n: number | null) => (n === null ? "" : n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

/** Export + delete, for the owner. Works whatever the billing state. */
export function WorkspaceData({ slug }: { slug: string }) {
  const [rows, setRows] = useState<ExportRow[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const load = useCallback(async () => {
    const r = await apiGet<{ exports: ExportRow[] }>("/api/tenant/workspace/exports");
    if (r.error) return void toast.error(r.error.message);
    setRows(r.data?.exports ?? []);
  }, []);
  useEffect(() => {
    let alive = true;
    apiGet<{ exports: ExportRow[] }>("/api/tenant/workspace/exports").then((r) => {
      if (alive && !r.error) setRows(r.data?.exports ?? []);
    });
    return () => {
      alive = false;
    };
  }, []);
  // While one is being prepared, check again every 15 s.
  const pending = rows?.some((r) => r.status === "QUEUED" || r.status === "RUNNING");
  useEffect(() => {
    if (!pending) return;
    const t = setInterval(load, 15_000);
    return () => clearInterval(t);
  }, [pending, load]);

  async function requestExport() {
    setBusy(true);
    const r = await apiPost("/api/tenant/workspace/exports", {});
    setBusy(false);
    if (r.error) return toast.error(r.error.message);
    toast.success("Export started. We'll e-mail you a download link when it's ready.");
    await load();
  }

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>Your data</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4 text-sm">
          <p className="text-muted-foreground">
            Download everything in this workspace: one spreadsheet (CSV) per table, a list of stored files and a summary. It takes a few minutes; we e-mail the owner a link that works for 7 days.
          </p>
          <Button onClick={requestExport} disabled={busy || !!pending}>
            {pending ? "Export being prepared…" : busy ? "Starting…" : "Export all data"}
          </Button>
          {rows && rows.length > 0 && (
            <ul className="divide-y rounded-md border">
              {rows.map((e) => (
                <li key={e.id} className="flex flex-wrap items-center justify-between gap-2 p-3">
                  <div className="space-y-0.5">
                    <p>
                      Asked {day(e.requestedAt)} <Badge variant={e.status === "READY" ? "secondary" : e.status === "FAILED" ? "destructive" : "outline"}>{EXPORT_STATUS[e.status]}</Badge>
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {e.status === "READY" && `${e.tables ?? 0} tables, ${(e.rows ?? 0).toLocaleString()} rows, ${size(e.sizeBytes)} · link works until ${day(e.expiresAt)}`}
                      {e.status === "FAILED" && e.error}
                      {e.status === "EXPIRED" && "The download link has expired; ask for a new export."}
                    </p>
                  </div>
                  {e.status === "READY" && (
                    <Button asChild size="sm" variant="outline">
                      <a href={`/api/tenant/workspace/exports/${e.id}/download`}>Download</a>
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <Card className="border-destructive/40">
        <CardHeader>
          <CardTitle>Delete this workspace</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          <p className="text-muted-foreground">
            Closes the workspace for everyone now, ends the subscription (nothing is refunded automatically) and deletes all data after a 30-day cooling-off. Invoices are kept as the law requires. Export your data first.
          </p>
          <Button variant="destructive" onClick={() => setDeleting(true)}>
            Delete workspace…
          </Button>
        </CardContent>
      </Card>
      <DeleteWorkspaceDialog open={deleting} onOpenChange={setDeleting} slug={slug} />
    </div>
  );
}

function DeleteWorkspaceDialog({ open, onOpenChange, slug }: { open: boolean; onOpenChange: (v: boolean) => void; slug: string }) {
  const [reason, setReason] = useState<(typeof DELETE_REASONS)[number]["value"] | "">("");
  const [comment, setComment] = useState("");
  const [confirm, setConfirm] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const typed = confirm.trim().toLowerCase() === slug.toLowerCase();

  async function submit() {
    if (!reason) return toast.error("Pick the reason that fits best.");
    setBusy(true);
    const r = await apiPost<{ deletionDueAt: string }>("/api/tenant/workspace/delete", { reason, confirm, password, ...(comment.trim() ? { comment: comment.trim() } : {}) });
    setBusy(false);
    if (r.error) return toast.error(r.error.message);
    toast.success(`Workspace closed. It will be deleted on ${day(r.data?.deletionDueAt)}.`);
    window.location.assign("/admin/auth/login?closed=1");
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Delete this workspace</DialogTitle>
          <DialogDescription>Everyone is signed out and nobody can use the workspace any more. After 30 days the data is deleted for good. To stop it in that time, contact OpsTrack support.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-2">
            <p className="text-sm font-medium">Why are you deleting it?</p>
            <ReasonPicker id="delete-reason" options={DELETE_REASONS} value={reason} onChange={setReason} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="delete-comment">Anything else? (optional)</Label>
            <Textarea id="delete-comment" value={comment} onChange={(e) => setComment(e.target.value)} maxLength={1000} rows={2} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="delete-confirm">
              Type <span className="font-mono">{slug}</span> to confirm
            </Label>
            <Input id="delete-confirm" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="off" spellCheck={false} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="delete-password">Your password</Label>
            <Input id="delete-password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
            Keep the workspace
          </Button>
          <Button variant="destructive" onClick={submit} disabled={busy || !reason || !typed || !password}>
            {busy ? "Deleting…" : "Delete workspace"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
