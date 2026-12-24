"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { toast } from "sonner";
import { apiDelete, apiPatch, apiPost } from "@/lib/client/api";
import type { Tenant360 } from "@/lib/platform/tenant-360";
import { StatusBadge } from "@/components/ds";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { Textarea } from "@/components/ui/textarea";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { ReasonDialog, useConfirm } from "@/components/ds";
import { TenantBillingActions } from "./billing-actions";

/**
 * CON-003: tenant 360° overview: health, lifecycle with the actions allowed
 * now (reason always required; deletion needs the slug typed and a second
 * approver), pending four-eyes requests, plan and billing, usage against
 * limits, and the lifecycle history.
 */

type Action = Tenant360["lifecycle"]["actions"][number];
type Approval = Tenant360["approvals"][number];

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString("en-NG", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "—");
const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("en-NG", { day: "numeric", month: "short", year: "numeric" }) : "—");
const human = (s: string) => s.replace(/_/g, " ").toLowerCase().replace(/^./, (c) => c.toUpperCase());

const HEALTH_TONE = { good: "success", watch: "warning", at_risk: "danger" } as const;
const HEALTH_LABEL = { good: "Healthy", watch: "Watch", at_risk: "At risk" } as const;
const USAGE_LABEL: Record<string, string> = { stations: "Stations", trucks: "Active trucks", users: "Active users", clients: "Active clients", aiCredits: "AI credits this month" };

export function Tenant360Overview({ data, viewerId, canWrite, canBilling = false }: { data: Tenant360; viewerId: string; canWrite: boolean; canBilling?: boolean }) {
  const { lifecycle, health, billing, usage, history, approvals } = data;
  const pending = approvals.filter((a) => a.status === "PENDING");
  const [dialog, setDialog] = useState<Action | null>(null);

  return (
    <div className="grid items-start gap-4 lg:grid-cols-3">
      <div className="flex flex-col gap-4 lg:col-span-2">
        <Card>
          <CardHeader className="border-b border-border/40 pb-3">
            <CardTitle className="text-sm font-semibold">Lifecycle</CardTitle>
            <CardDescription className="text-xs">Every change needs a reason and is written to the history below and the audit log.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4 pt-4">
            <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm md:grid-cols-3">
              <Field label="Status">
                <StatusBadge status={lifecycle.status} tone={lifecycle.status === "SUSPENDED" ? "warning" : lifecycle.status === "PENDING_DELETION" ? "danger" : undefined} />
              </Field>
              <Field label="Access">{lifecycle.readOnlyAt ? <StatusBadge tone="warning">Read-only since {day(lifecycle.readOnlyAt)}</StatusBadge> : "Full"}</Field>
              <Field label="Reason">{lifecycle.statusReason ?? "—"}</Field>
              {lifecycle.suspendedAt ? <Field label="Suspended">{when(lifecycle.suspendedAt)}</Field> : null}
              {lifecycle.archivedAt ? <Field label="Archived">{when(lifecycle.archivedAt)}</Field> : null}
              {lifecycle.deletionDueAt ? (
                <Field label="Deletion due">
                  <span className="text-destructive">{day(lifecycle.deletionDueAt)}</span>
                </Field>
              ) : null}
            </dl>
            {lifecycle.status === "PENDING_DELETION" ? (
              <p role="status" className="rounded-md border border-destructive-border bg-destructive-soft px-3 py-2 text-xs text-destructive-soft-foreground">
                Deletion is scheduled. The workspace can be brought back with Cancel deletion until it is carried out.
              </p>
            ) : null}
            {canWrite ? (
              <div className="flex flex-wrap gap-2">
                {lifecycle.actions.length === 0 ? <span className="text-xs text-muted-foreground">No actions are available in this state.</span> : null}
                {lifecycle.actions.map((a) => (
                  <Button key={a.action} size="sm" variant={a.destructive ? "destructive" : "outline"} onClick={() => setDialog(a)} disabled={a.fourEyes && pending.some((p) => p.kind === `tenant.${a.action}`)}>
                    {a.label}
                    {a.fourEyes ? <span className="text-xs opacity-80">(needs approval)</span> : null}
                  </Button>
                ))}
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">You can view this workspace but not change it.</p>
            )}
          </CardContent>
        </Card>

        {approvals.length > 0 ? <ApprovalsCard approvals={approvals} viewerId={viewerId} canWrite={canWrite} /> : null}

        <Card>
          <CardHeader className="border-b border-border/40 pb-3">
            <div className="flex items-center justify-between gap-2">
              <CardTitle className="text-sm font-semibold">Plan and billing</CardTitle>
              <Button size="sm" variant="ghost" asChild>
                <Link href="/billing">Open in Billing</Link>
              </Button>
            </div>
          </CardHeader>
          <CardContent className="flex flex-col gap-4 pt-4">
            <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm md:grid-cols-4">
              <Field label="Plan">{billing.subscription ? `${billing.subscription.planName} (v${billing.subscription.planVersion})` : "No subscription (legacy)"}</Field>
              <Field label="Subscription">{billing.subscription ? <StatusBadge status={billing.subscription.status} /> : "—"}</Field>
              <Field label={billing.subscription?.status === "TRIALING" ? "Trial ends" : "Period ends"}>
                {billing.subscription ? day(billing.subscription.status === "TRIALING" ? billing.subscription.trialEndsAt : billing.subscription.currentPeriodEnd) : day(billing.legacyTrialEndsAt)}
                {billing.subscription?.cancelAtPeriodEnd ? <span className="ml-1 text-xs text-muted-foreground">(cancels)</span> : null}
              </Field>
              <Field label="Credit">{billing.credit}</Field>
            </dl>
            {billing.overdueCount > 0 ? (
              <p role="status" className="rounded-md border border-warning-border bg-warning-soft px-3 py-2 text-xs text-warning-soft-foreground">
                {billing.overdueCount} overdue invoice{billing.overdueCount === 1 ? "" : "s"}, {billing.overdueTotal} outstanding.
              </p>
            ) : null}
            {billing.invoices.length === 0 ? (
              <p className="text-xs text-muted-foreground">No invoices yet.</p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Invoice</TableHead>
                    <TableHead>Kind</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="text-right">Total</TableHead>
                    <TableHead className="text-right">Paid</TableHead>
                    <TableHead>Due</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {billing.invoices.map((i) => (
                    <TableRow key={i.id}>
                      <TableCell className="font-mono text-xs">{i.number ?? "Draft"}</TableCell>
                      <TableCell className="text-xs">{human(i.kind)}</TableCell>
                      <TableCell>
                        <StatusBadge status={i.status} />
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{i.total}</TableCell>
                      <TableCell className="text-right tabular-nums">{i.paid}</TableCell>
                      <TableCell className="text-xs text-muted-foreground">{day(i.dueAt)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
            {canBilling ? <TenantBillingActions tenantId={data.tenant.id} hasSubscription={!!billing.subscription} /> : null}
          </CardContent>
        </Card>

        <TimelineCard timeline={data.timeline} hasHistory={history.length > 0} />
      </div>

      <div className="flex flex-col gap-4">
        <Card>
          <CardHeader className="border-b border-border/40 pb-3">
            <div className="flex items-center justify-between gap-2">
              <CardTitle className="text-sm font-semibold">Health</CardTitle>
              <StatusBadge tone={HEALTH_TONE[health.grade]}>
                {HEALTH_LABEL[health.grade]} · {health.score}
              </StatusBadge>
            </div>
          </CardHeader>
          <CardContent className="pt-4">
            {health.signals.length === 0 ? (
              <p className="text-xs text-muted-foreground">Nothing needs attention.</p>
            ) : (
              <ul className="flex list-disc flex-col gap-1 pl-4 text-xs text-muted-foreground">
                {health.signals.map((s) => (
                  <li key={s}>{s}</li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        <NotesCard tenantId={data.tenant.id} notes={data.notes} viewerId={viewerId} />

        <Card>
          <CardHeader className="border-b border-border/40 pb-3">
            <CardTitle className="text-sm font-semibold">Usage and limits</CardTitle>
            <CardDescription className="text-xs">Limits come from the plan, add-ons and overrides. No limit means unlimited.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-3 pt-4">
            {usage.map((u) => {
              const pct = u.limit ? Math.min(100, Math.round((u.used / u.limit) * 100)) : null;
              return (
                <div key={u.key} className="flex flex-col gap-1">
                  <div className="flex items-center justify-between text-sm">
                    <span>{USAGE_LABEL[u.key] ?? u.key}</span>
                    <span className={cn("tabular-nums", pct !== null && pct >= 100 ? "text-destructive" : "text-muted-foreground")}>
                      {u.used.toLocaleString()} / {u.limit === null ? "No limit" : u.limit.toLocaleString()}
                    </span>
                  </div>
                  {pct !== null ? <Progress value={pct} aria-label={`${USAGE_LABEL[u.key] ?? u.key}: ${pct}% of limit`} /> : null}
                </div>
              );
            })}
          </CardContent>
        </Card>
      </div>

      {dialog ? <ActionDialog tenantId={data.tenant.id} slug={data.tenant.slug} action={dialog} onClose={() => setDialog(null)} /> : null}
    </div>
  );
}

type TimelineItem = Tenant360["timeline"][number];
type Note = Tenant360["notes"][number];

const TIMELINE_FILTERS = [
  { key: "all", label: "Everything" },
  { key: "note", label: "Notes" },
  { key: "ticket", label: "Support" },
  { key: "lifecycle", label: "Lifecycle" },
  { key: "billing", label: "Billing" },
] as const;
const TIMELINE_TONE: Record<TimelineItem["type"], string> = {
  note: "border-primary",
  ticket: "border-warning-border",
  lifecycle: "border-border",
  invoice: "border-border",
  payment: "border-success-border",
  credit: "border-border",
};

/** CON-003: notes, support tickets, lifecycle changes and billing events in one list, newest first. */
function TimelineCard({ timeline, hasHistory }: { timeline: TimelineItem[]; hasHistory: boolean }) {
  const [filter, setFilter] = useState<(typeof TIMELINE_FILTERS)[number]["key"]>("all");
  const shown = timeline.filter((t) => filter === "all" || (filter === "billing" ? t.type === "invoice" || t.type === "payment" || t.type === "credit" : t.type === filter));
  return (
    <Card>
      <CardHeader className="border-b border-border/40 pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="text-sm font-semibold">Timeline</CardTitle>
          <div role="group" aria-label="Show on the timeline" className="flex flex-wrap gap-1">
            {TIMELINE_FILTERS.map((f) => (
              <Button key={f.key} size="sm" variant={filter === f.key ? "secondary" : "ghost"} aria-pressed={filter === f.key} onClick={() => setFilter(f.key)}>
                {f.label}
              </Button>
            ))}
          </div>
        </div>
        {!hasHistory ? <CardDescription className="text-xs">No status changes recorded yet.</CardDescription> : null}
      </CardHeader>
      <CardContent className="pt-4">
        {shown.length === 0 ? (
          <p className="text-xs text-muted-foreground">Nothing to show here yet.</p>
        ) : (
          <ol className="flex flex-col gap-3">
            {shown.map((t) => (
              <li key={t.id} className={cn("flex flex-col gap-0.5 border-l-2 pl-3 text-sm", TIMELINE_TONE[t.type])}>
                <span className="font-medium first-letter:uppercase">{t.href ? <Link className="underline-offset-2 hover:underline" href={t.href}>{t.title}</Link> : t.title}</span>
                {t.detail ? <span className="whitespace-pre-line text-xs text-muted-foreground">{t.detail}</span> : null}
                <span className="text-xs text-muted-foreground">
                  {when(t.at)}
                  {t.actor ? ` · ${t.actor}` : ""}
                </span>
              </li>
            ))}
          </ol>
        )}
      </CardContent>
    </Card>
  );
}

const NOTE_KINDS = [
  { value: "NOTE", label: "Note" },
  { value: "CALL", label: "Call" },
  { value: "MEETING", label: "Meeting" },
  { value: "RISK", label: "Risk" },
  { value: "BILLING", label: "Billing" },
] as const;

/** CON-003: staff notes on the workspace. Never shown to the workspace; only the author (or an owner) can change one. */
function NotesCard({ tenantId, notes, viewerId }: { tenantId: string; notes: Note[]; viewerId: string }) {
  const router = useRouter();
  const [body, setBody] = useState("");
  const [kind, setKind] = useState<string>("NOTE");
  const [pinned, setPinned] = useState(false);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<{ id: string; body: string } | null>(null);
  const [confirm, confirmDialog] = useConfirm();

  async function add() {
    setBusy(true);
    const res = await apiPost(`/api/platform/tenants/${tenantId}/notes`, { kind, body: body.trim(), pinned });
    setBusy(false);
    if (res.error) return toast.error(res.error.message);
    setBody("");
    setPinned(false);
    toast.success("Note added.");
    router.refresh();
  }
  async function patch(id: string, change: Record<string, unknown>) {
    const res = await apiPatch(`/api/platform/tenants/${tenantId}/notes/${id}`, change);
    if (res.error) return toast.error(res.error.message);
    setEditing(null);
    router.refresh();
  }
  async function remove(n: Note) {
    if (!(await confirm({ title: "Remove this note?", description: "It disappears from the timeline. The audit log keeps a record that it existed.", confirmLabel: "Remove", destructive: true }))) return;
    const res = await apiDelete(`/api/platform/tenants/${tenantId}/notes/${n.id}`);
    if (res.error) return toast.error(res.error.message);
    router.refresh();
  }

  return (
    <Card>
      <CardHeader className="border-b border-border/40 pb-3">
        <CardTitle className="text-sm font-semibold">Staff notes</CardTitle>
        <CardDescription className="text-xs">Only console staff see these.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3 pt-4">
        <div className="flex flex-col gap-2">
          <Label htmlFor="note-body" className="sr-only">New note</Label>
          <Textarea id="note-body" rows={3} value={body} onChange={(e) => setBody(e.target.value)} placeholder="What happened, what was agreed, what to watch" maxLength={4000} />
          <div className="flex flex-wrap items-center gap-2">
            <Label htmlFor="note-kind" className="sr-only">Kind</Label>
            <select id="note-kind" className="h-8 rounded-md border bg-background px-2 text-sm" value={kind} onChange={(e) => setKind(e.target.value)}>
              {NOTE_KINDS.map((k) => (
                <option key={k.value} value={k.value}>{k.label}</option>
              ))}
            </select>
            <label className="flex items-center gap-1 text-xs">
              <input type="checkbox" checked={pinned} onChange={(e) => setPinned(e.target.checked)} /> Pin
            </label>
            <Button size="sm" className="ml-auto" onClick={add} disabled={busy || body.trim().length < 2}>
              {busy ? "Saving…" : "Add note"}
            </Button>
          </div>
        </div>
        {notes.length === 0 ? <p className="text-xs text-muted-foreground">No notes yet.</p> : null}
        <ul className="flex flex-col gap-2">
          {notes.map((n) => (
            <li key={n.id} className={cn("rounded-md border p-2 text-sm", n.pinned && "border-primary/50 bg-primary/5")}>
              <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                <span>
                  {NOTE_KINDS.find((k) => k.value === n.kind)?.label ?? "Note"}
                  {n.pinned ? " · pinned" : ""} · {n.author} · {when(n.createdAt)}
                  {n.editedAt ? " (edited)" : ""}
                </span>
              </div>
              {editing?.id === n.id ? (
                <div className="mt-1 flex flex-col gap-2">
                  <Label htmlFor={`note-edit-${n.id}`} className="sr-only">Edit note</Label>
                  <Textarea id={`note-edit-${n.id}`} rows={3} value={editing.body} onChange={(e) => setEditing({ id: n.id, body: e.target.value })} maxLength={4000} />
                  <div className="flex gap-2">
                    <Button size="sm" onClick={() => void patch(n.id, { body: editing.body.trim() })} disabled={editing.body.trim().length < 2}>Save</Button>
                    <Button size="sm" variant="ghost" onClick={() => setEditing(null)}>Cancel</Button>
                  </div>
                </div>
              ) : (
                <p className="mt-1 whitespace-pre-line">{n.body}</p>
              )}
              {n.authorId === viewerId && editing?.id !== n.id ? (
                <div className="mt-1 flex gap-1">
                  <Button size="sm" variant="ghost" onClick={() => setEditing({ id: n.id, body: n.body })}>Edit</Button>
                  <Button size="sm" variant="ghost" onClick={() => void patch(n.id, { pinned: !n.pinned })}>{n.pinned ? "Unpin" : "Pin"}</Button>
                  <Button size="sm" variant="ghost" onClick={() => void remove(n)}>Remove</Button>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
        {confirmDialog}
      </CardContent>
    </Card>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs font-medium uppercase tracking-wider text-muted-foreground">{label}</dt>
      <dd className="mt-1 break-words font-medium">{children}</dd>
    </div>
  );
}

function ActionDialog({ tenantId, slug, action, onClose }: { tenantId: string; slug: string; action: Action; onClose: () => void }) {
  const router = useRouter();
  const [reason, setReason] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ready = reason.trim().length > 0 && (!action.destructive || confirm.trim().toLowerCase() === slug.toLowerCase());

  async function submit() {
    setBusy(true);
    setError(null);
    const res = await apiPost<{ outcome: "done" | "approval_requested" }>(`/api/platform/tenants/${tenantId}/lifecycle`, {
      action: action.action,
      reason: reason.trim(),
      ...(action.destructive ? { confirm: confirm.trim() } : {}),
    });
    setBusy(false);
    if (res.error) {
      // step_up_required opens the authenticator prompt; the user can submit again after.
      setError(res.error.message);
      return;
    }
    toast.success(res.data?.outcome === "approval_requested" ? "Sent for approval. A different staff member has to approve it." : `${action.label}: done.`);
    onClose();
    router.refresh();
  }

  return (
    <Dialog open onOpenChange={(open) => (!open ? onClose() : null)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{action.label}</DialogTitle>
          <DialogDescription>
            {action.description}
            {action.action === "cancel_deletion" ? null : " The workspace owners are told by e-mail and in the app (your reason is not shared)."}
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="lifecycle-reason">Reason</Label>
            <Textarea id="lifecycle-reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} rows={3} placeholder="Why? This is kept in the history and the audit log." />
          </div>
          {action.destructive ? (
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="lifecycle-confirm">
                Type <span className="font-mono">{slug}</span> to confirm
              </Label>
              <Input id="lifecycle-confirm" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="off" spellCheck={false} />
            </div>
          ) : null}
          {action.revokesSessions ? <p className="text-xs text-muted-foreground">Everyone signed in to this workspace will be signed out.</p> : null}
          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button variant={action.destructive ? "destructive" : "default"} onClick={submit} disabled={!ready || busy}>
            {busy ? "Working…" : action.fourEyes ? "Request approval" : action.label}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function ApprovalsCard({ approvals, viewerId, canWrite, showTenant = false }: { approvals: Approval[]; viewerId: string; canWrite: boolean; showTenant?: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [confirm, confirmDialog] = useConfirm();
  // UX-002: the reject note comes from ReasonDialog, not window.prompt.
  const [rejecting, setRejecting] = useState<Approval | null>(null);

  async function decide(a: Approval, decision: "approve" | "reject" | "cancel", note?: string): Promise<boolean> {
    if (decision === "reject" && !note) {
      setRejecting(a);
      return false;
    }
    if (decision === "approve" && !(await confirm({ title: `Approve "${a.label}"${a.tenantName ? ` for ${a.tenantName}` : ""}?`, description: "It runs at once.", confirmLabel: "Approve" }))) return false;
    setBusy(a.id);
    const res = await apiPost(`/api/platform/approvals/${a.id}`, { decision, note });
    setBusy(null);
    if (res.error) {
      toast.error(res.error.message);
      return false;
    }
    toast.success(decision === "approve" ? "Approved and carried out." : decision === "reject" ? "Rejected." : "Withdrawn.");
    router.refresh();
    return true;
  }

  return (
    <Card>
      {confirmDialog}
      <ReasonDialog
        open={rejecting !== null}
        onOpenChange={(o) => {
          if (!o) setRejecting(null);
        }}
        title={rejecting ? `Reject "${rejecting.label}"?` : "Reject request"}
        description="The person who asked sees this note. It is audited."
        confirmLabel="Reject"
        onConfirm={async (reason) => (rejecting ? decide(rejecting, "reject", reason) : false)}
      />
      <CardHeader className="border-b border-border/40 pb-3">
        <CardTitle className="text-sm font-semibold">Approval requests</CardTitle>
        <CardDescription className="text-xs">Destructive actions need a second staff member. Requests expire after 72 hours.</CardDescription>
      </CardHeader>
      <CardContent className="p-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Request</TableHead>
              {showTenant ? <TableHead>Workspace</TableHead> : null}
              <TableHead>Asked by</TableHead>
              <TableHead>Status</TableHead>
              <TableHead className="text-right">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {approvals.map((a) => {
              const mine = a.requestedById === viewerId;
              const open = a.status === "PENDING";
              return (
                <TableRow key={a.id}>
                  <TableCell>
                    <div className="font-medium">{a.label}</div>
                    {a.targetName ? (
                      <div className="text-xs">
                        <Link className="text-primary hover:underline" href={`/users/${a.targetId}`}>{a.targetName}</Link>
                        {a.detail ? <span className="text-muted-foreground"> · {a.detail}</span> : null}
                      </div>
                    ) : null}
                    <div className="text-xs text-muted-foreground">{a.reason}</div>
                    {a.decisionNote ? <div className="text-xs text-muted-foreground">Note: {a.decisionNote}</div> : null}
                  </TableCell>
                  {showTenant ? (
                    <TableCell className="text-sm">{a.tenantId ? <Link className="text-primary hover:underline" href={`/tenants/${a.tenantId}`}>{a.tenantName ?? a.tenantId}</Link> : "—"}</TableCell>
                  ) : null}
                  <TableCell className="text-xs">
                    <div>{a.requestedBy}</div>
                    <div className="text-muted-foreground">{when(a.requestedAt)}</div>
                  </TableCell>
                  <TableCell>
                    <StatusBadge status={a.status} />
                    {open ? <div className="mt-1 text-xs text-muted-foreground">Expires {when(a.expiresAt)}</div> : a.decidedBy ? <div className="mt-1 text-xs text-muted-foreground">by {a.decidedBy}</div> : null}
                  </TableCell>
                  <TableCell className="text-right">
                    {open && canWrite ? (
                      <div className="flex justify-end gap-1.5">
                        {mine ? (
                          <Button size="sm" variant="ghost" disabled={busy === a.id} onClick={() => decide(a, "cancel")}>
                            Withdraw
                          </Button>
                        ) : (
                          <>
                            <Button size="sm" variant="outline" disabled={busy === a.id} onClick={() => decide(a, "reject")}>
                              Reject
                            </Button>
                            <Button size="sm" disabled={busy === a.id} onClick={() => decide(a, "approve")}>
                              Approve
                            </Button>
                          </>
                        )}
                      </div>
                    ) : null}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}
