"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { apiGet, apiPatch, apiPost } from "@/lib/client/api";
import { useConfirm } from "@/components/ds/confirm-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

/** CON-009: console support desk: inbox, ticket view with replies / notes / macros, and macro management. */

type Status = "OPEN" | "PENDING" | "ON_HOLD" | "RESOLVED" | "CLOSED";
type Priority = "LOW" | "NORMAL" | "HIGH" | "URGENT";
type SlaState = "met" | "due" | "breached" | "paused";
type Sla = { firstResponse: SlaState; resolution: SlaState; breached: boolean };
type Row = {
  id: string;
  number: number;
  subject: string;
  status: Status;
  priority: Priority;
  channel: string;
  tenant: { id: string; name: string } | null;
  requester: string;
  assignee: { id: string; name: string } | null;
  sla: Sla;
  firstResponseDueAt: string;
  resolutionDueAt: string;
  lastMessageAt: string;
};
type Detail = {
  id: string;
  number: number;
  subject: string;
  status: Status;
  priority: Priority;
  channel: string;
  tenant: { id: string; name: string; slug: string } | null;
  requester: { userId: string | null; name: string | null; email: string | null; phone: string | null };
  assignee: { id: string; name: string } | null;
  sla: Sla;
  firstResponseDueAt: string;
  resolutionDueAt: string;
  csat: { score: number; comment: string | null } | null;
  messages: Array<{ id: string; authorType: string; authorName: string | null; body: string; internal: boolean; channel: string; deliveryStatus: string | null; deliveryError: string | null; at: string }>;
};
type Macro = { id: string; name: string; body: string; setStatus: Status | null; active: boolean };

const STATUSES: Status[] = ["OPEN", "PENDING", "ON_HOLD", "RESOLVED", "CLOSED"];
const PRIORITIES: Priority[] = ["LOW", "NORMAL", "HIGH", "URGENT"];
const CHANNEL_LABEL: Record<string, string> = { IN_APP: "In app", EMAIL: "E-mail", WHATSAPP: "WhatsApp", CONSOLE: "Logged by staff" };
const label = (s: string) => s.toLowerCase().replace("_", " ");
const selectCls = "h-9 rounded-md border bg-background px-2 text-sm";
const when = (iso: string) => new Date(iso).toLocaleString();

function SlaBadge({ sla }: { sla: Sla }) {
  if (sla.breached) return <Badge variant="destructive">SLA breached</Badge>;
  if (sla.firstResponse === "due") return <Badge variant="outline">awaiting first answer</Badge>;
  if (sla.resolution === "paused") return <Badge variant="secondary">SLA paused (waiting on requester)</Badge>;
  return null;
}

function TicketView({ id, canWrite, staff, tenants, macros, onChanged }: { id: string; canWrite: boolean; staff: Array<{ id: string; name: string }>; tenants: Array<{ id: string; name: string }>; macros: Macro[]; onChanged: () => void }) {
  const [t, setT] = useState<Detail | null>(null);
  const [body, setBody] = useState("");
  const [macroId, setMacroId] = useState("");
  const [internal, setInternal] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirm, confirmDialog] = useConfirm();

  const load = useCallback(async () => {
    const r = await apiGet<Detail>(`/api/platform/support/tickets/${id}`);
    if (r.error) return void toast.error(r.error.message);
    setT(r.data);
  }, [id]);

  useEffect(() => {
    let alive = true;
    apiGet<Detail>(`/api/platform/support/tickets/${id}`).then((r) => {
      if (!alive) return;
      if (r.error) return void toast.error(r.error.message);
      setT(r.data);
    });
    return () => {
      alive = false;
    };
  }, [id]);

  async function patch(change: Record<string, unknown>, done: string) {
    if (change.status === "CLOSED" && !(await confirm({ title: "Close this ticket?", description: "A closed ticket can't be reopened; the requester would have to open a new one.", confirmLabel: "Close ticket", destructive: true }))) return;
    const r = await apiPatch(`/api/platform/support/tickets/${id}`, change);
    if (r.error) return void toast.error(r.error.message);
    toast.success(done);
    await load();
    onChanged();
  }

  async function send(setStatus?: Status) {
    if (!body.trim() && !macroId) return toast.error("Write a reply or pick a macro.");
    setBusy(true);
    const r = await apiPost<{ delivery: { status: string; error?: string } | null }>(`/api/platform/support/tickets/${id}/messages`, { body: body.trim() || undefined, macroId: macroId || undefined, internal, setStatus });
    setBusy(false);
    if (r.error) return void toast.error(r.error.message);
    const d = r.data?.delivery;
    if (d && d.status !== "SENT") toast.warning(`Saved, but not delivered: ${d.error ?? d.status.toLowerCase()}`);
    else toast.success(internal ? "Note added." : "Reply sent.");
    setBody("");
    setMacroId("");
    await load();
    onChanged();
  }

  if (!t) return <p className="text-sm text-muted-foreground">Loading…</p>;
  const closed = t.status === "CLOSED";
  return (
    <Card>
      {confirmDialog}
      <CardHeader>
        <CardTitle>
          #{t.number} {t.subject}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <Badge variant="outline">{CHANNEL_LABEL[t.channel] ?? t.channel}</Badge>
          <SlaBadge sla={t.sla} />
          <span className="text-muted-foreground">
            First answer due {when(t.firstResponseDueAt)} ({t.sla.firstResponse}) · resolve by {when(t.resolutionDueAt)} ({t.sla.resolution})
          </span>
        </div>
        <p className="text-sm">
          From {t.requester.name ?? "unknown"}
          {t.requester.email ? ` · ${t.requester.email}` : ""}
          {t.requester.phone ? ` · ${t.requester.phone}` : ""}
          {t.tenant ? ` · ${t.tenant.name} (${t.tenant.slug})` : " · not linked to a workspace"}
        </p>
        {t.csat && (
          <p className="text-sm">
            Rated {t.csat.score}/5{t.csat.comment ? `: “${t.csat.comment}”` : ""}
          </p>
        )}

        {canWrite && (
          <div className="flex flex-wrap gap-3">
            <div className="grid gap-1">
              <Label htmlFor="tk-status">Status</Label>
              <select id="tk-status" className={selectCls} value={t.status} disabled={closed} onChange={(e) => patch({ status: e.target.value }, "Status changed.")}>
                {STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {label(s)}
                  </option>
                ))}
              </select>
            </div>
            <div className="grid gap-1">
              <Label htmlFor="tk-priority">Priority</Label>
              <select id="tk-priority" className={selectCls} value={t.priority} disabled={closed} onChange={(e) => patch({ priority: e.target.value }, "Priority changed; SLA targets updated.")}>
                {PRIORITIES.map((p) => (
                  <option key={p} value={p}>
                    {label(p)}
                  </option>
                ))}
              </select>
            </div>
            <div className="grid gap-1">
              <Label htmlFor="tk-assignee">Assigned to</Label>
              <select id="tk-assignee" className={selectCls} value={t.assignee?.id ?? ""} disabled={closed} onChange={(e) => patch({ assignedToId: e.target.value || null }, "Assignment changed.")}>
                <option value="">Nobody</option>
                {staff.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
            {!t.tenant && (
              <div className="grid gap-1">
                <Label htmlFor="tk-tenant">Link to workspace</Label>
                <select id="tk-tenant" className={selectCls} value="" onChange={(e) => e.target.value && patch({ tenantId: e.target.value }, "Linked to the workspace.")}>
                  <option value="">Choose…</option>
                  {tenants.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>
        )}

        <ol className="space-y-3">
          {t.messages.map((m) => (
            <li key={m.id} className={`rounded-md border p-3 text-sm ${m.internal ? "border-dashed bg-amber-50 dark:bg-amber-950/30" : m.authorType === "STAFF" ? "bg-muted/40" : ""}`}>
              <p className="mb-1 text-xs text-muted-foreground">
                {m.internal ? "Internal note · " : ""}
                {m.authorName ?? (m.authorType === "REQUESTER" ? "Requester" : "Staff")} · {when(m.at)}
                {m.deliveryStatus && m.deliveryStatus !== "SENT" ? ` · not delivered: ${m.deliveryError ?? m.deliveryStatus.toLowerCase()}` : ""}
              </p>
              <p className="whitespace-pre-wrap">{m.body}</p>
            </li>
          ))}
        </ol>

        {canWrite && !closed && (
          <form
            className="space-y-2"
            onSubmit={(e) => {
              e.preventDefault();
              void send();
            }}
          >
            <Label htmlFor="tk-reply">{internal ? "Internal note (the requester never sees it)" : "Reply to the requester"}</Label>
            <Textarea id="tk-reply" rows={5} value={body} onChange={(e) => setBody(e.target.value)} placeholder={macroId ? "Optional text above the macro" : "Write your answer…"} />
            <div className="flex flex-wrap items-center gap-2">
              <select aria-label="Macro" className={selectCls} value={macroId} onChange={(e) => setMacroId(e.target.value)}>
                <option value="">No macro</option>
                {macros.filter((m) => m.active).map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
              <label className="flex items-center gap-1 text-sm">
                <input type="checkbox" checked={internal} onChange={(e) => setInternal(e.target.checked)} /> Internal note
              </label>
              <Button type="submit" disabled={busy}>
                {internal ? "Add note" : "Send"}
              </Button>
              {!internal && (
                <Button type="button" variant="outline" disabled={busy} onClick={() => send("RESOLVED")}>
                  Send and resolve
                </Button>
              )}
            </div>
          </form>
        )}
      </CardContent>
    </Card>
  );
}

function NewTicketForm({ tenants, onDone }: { tenants: Array<{ id: string; name: string }>; onDone: (id: string) => void }) {
  const [tenantId, setTenantId] = useState("");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [priority, setPriority] = useState<Priority>("NORMAL");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit() {
    setBusy(true);
    const r = await apiPost<{ ticket: { id: string; number: number } }>("/api/platform/support/tickets", {
      tenantId: tenantId || null,
      subject,
      body,
      priority,
      requesterName: name || undefined,
      requesterEmail: email || undefined,
      requesterPhone: phone || undefined,
    });
    setBusy(false);
    if (r.error || !r.data) return void toast.error(r.error?.message ?? "Could not log the ticket.");
    toast.success(`Ticket #${r.data.ticket.number} logged.`);
    onDone(r.data.ticket.id);
  }

  return (
    <form
      className="grid gap-3 rounded-md border bg-muted/30 p-3 sm:grid-cols-2"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <div className="grid gap-1">
        <Label htmlFor="nt-tenant">Workspace</Label>
        <select id="nt-tenant" className={selectCls} value={tenantId} onChange={(e) => setTenantId(e.target.value)}>
          <option value="">Not a workspace yet</option>
          {tenants.map((w) => (
            <option key={w.id} value={w.id}>
              {w.name}
            </option>
          ))}
        </select>
      </div>
      <div className="grid gap-1">
        <Label htmlFor="nt-priority">Priority</Label>
        <select id="nt-priority" className={selectCls} value={priority} onChange={(e) => setPriority(e.target.value as Priority)}>
          {PRIORITIES.map((p) => (
            <option key={p} value={p}>
              {label(p)}
            </option>
          ))}
        </select>
      </div>
      <div className="grid gap-1">
        <Label htmlFor="nt-name">Caller&apos;s name</Label>
        <Input id="nt-name" value={name} onChange={(e) => setName(e.target.value)} />
      </div>
      <div className="grid gap-1">
        <Label htmlFor="nt-email">E-mail (replies go here)</Label>
        <Input id="nt-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@example.com" />
      </div>
      <div className="grid gap-1">
        <Label htmlFor="nt-phone">Phone</Label>
        <Input id="nt-phone" value={phone} onChange={(e) => setPhone(e.target.value)} />
      </div>
      <div className="grid gap-1">
        <Label htmlFor="nt-subject">Subject</Label>
        <Input id="nt-subject" value={subject} onChange={(e) => setSubject(e.target.value)} />
      </div>
      <div className="grid gap-1 sm:col-span-2">
        <Label htmlFor="nt-body">What they asked</Label>
        <Textarea id="nt-body" rows={3} value={body} onChange={(e) => setBody(e.target.value)} />
      </div>
      <div className="sm:col-span-2">
        <Button type="submit" disabled={busy}>
          Log ticket
        </Button>
      </div>
    </form>
  );
}

function MacrosCard({ macros, canWrite, onChanged }: { macros: Macro[]; canWrite: boolean; onChanged: () => void }) {
  const [name, setName] = useState("");
  const [body, setBody] = useState("");
  const [setStatus, setSetStatus] = useState("");

  async function create() {
    const r = await apiPost("/api/platform/support/macros", { name, body, setStatus: setStatus || null });
    if (r.error) return void toast.error(r.error.message);
    toast.success("Macro saved.");
    setName("");
    setBody("");
    setSetStatus("");
    onChanged();
  }

  async function toggle(m: Macro) {
    const r = await apiPatch(`/api/platform/support/macros/${m.id}`, { active: !m.active });
    if (r.error) return void toast.error(r.error.message);
    onChanged();
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Macros</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-sm text-muted-foreground">
          Canned replies. {"{{name}}"}, {"{{number}}"} and {"{{workspace}}"} are filled in when sent. A macro can also move the ticket (for example to resolved).
        </p>
        {macros.length === 0 ? (
          <p className="text-sm text-muted-foreground">No macros yet.</p>
        ) : (
          <ul className="space-y-2 text-sm">
            {macros.map((m) => (
              <li key={m.id} className="rounded-md border p-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium">
                    {m.name} {m.setStatus ? <Badge variant="outline">→ {label(m.setStatus)}</Badge> : null} {!m.active ? <Badge variant="outline">off</Badge> : null}
                  </span>
                  {canWrite && (
                    <Button size="sm" variant="ghost" onClick={() => toggle(m)}>
                      {m.active ? "Switch off" : "Switch on"}
                    </Button>
                  )}
                </div>
                <p className="mt-1 whitespace-pre-wrap text-muted-foreground">{m.body}</p>
              </li>
            ))}
          </ul>
        )}
        {canWrite && (
          <form
            className="grid gap-2 rounded-md border bg-muted/30 p-3"
            onSubmit={(e) => {
              e.preventDefault();
              void create();
            }}
          >
            <div className="flex flex-wrap gap-2">
              <Input aria-label="Macro name" className="max-w-xs" placeholder="Name, e.g. Password reset" value={name} onChange={(e) => setName(e.target.value)} />
              <select aria-label="Move ticket to" className={selectCls} value={setStatus} onChange={(e) => setSetStatus(e.target.value)}>
                <option value="">Leave status</option>
                {STATUSES.filter((s) => s !== "OPEN").map((s) => (
                  <option key={s} value={s}>
                    Move to {label(s)}
                  </option>
                ))}
              </select>
            </div>
            <Textarea aria-label="Macro text" rows={3} placeholder="Hi {{name}}, …" value={body} onChange={(e) => setBody(e.target.value)} />
            <div>
              <Button type="submit" variant="outline">
                Add macro
              </Button>
            </div>
          </form>
        )}
      </CardContent>
    </Card>
  );
}

export function SupportDesk({ viewerId, canWrite, staff, tenants, initialQuery = "" }: { viewerId: string; canWrite: boolean; staff: Array<{ id: string; name: string }>; tenants: Array<{ id: string; name: string }>; initialQuery?: string }) {
  // A ticket opened from the console search (⌘K) arrives as ?q=#123; show it whatever its status.
  const [status, setStatus] = useState(initialQuery ? "" : "ACTIVE");
  const [assignee, setAssignee] = useState("");
  const [breached, setBreached] = useState(false);
  const [q, setQ] = useState(initialQuery);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [next, setNext] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [macros, setMacros] = useState<Macro[]>([]);
  const [creating, setCreating] = useState(false);

  const query = useCallback(
    (cursor?: string) => {
      const p = new URLSearchParams();
      if (status) p.set("status", status);
      if (assignee) p.set("assignee", assignee);
      if (breached) p.set("breached", "1");
      if (q.trim()) p.set("q", q.trim());
      if (cursor) p.set("cursor", cursor);
      return `/api/platform/support/tickets?${p}`;
    },
    [status, assignee, breached, q],
  );

  const fetchPage = useCallback(
    async (cursor?: string) => {
      const r = await apiGet<{ tickets: Row[]; counts: Record<string, number>; nextCursor: string | null }>(query(cursor));
      if (r.error) return void toast.error(r.error.message);
      setRows((prev) => (cursor ? [...(prev ?? []), ...(r.data?.tickets ?? [])] : (r.data?.tickets ?? [])));
      setCounts(r.data?.counts ?? {});
      setNext(r.data?.nextCursor ?? null);
    },
    [query],
  );

  const loadMacros = useCallback(async () => {
    const r = await apiGet<{ macros: Macro[] }>("/api/platform/support/macros?all=1");
    if (!r.error) setMacros(r.data?.macros ?? []);
  }, []);

  useEffect(() => {
    let alive = true;
    apiGet<{ tickets: Row[]; counts: Record<string, number>; nextCursor: string | null }>(query()).then((r) => {
      if (!alive) return;
      if (r.error) return void toast.error(r.error.message);
      setRows(r.data?.tickets ?? []);
      setCounts(r.data?.counts ?? {});
      setNext(r.data?.nextCursor ?? null);
    });
    apiGet<{ macros: Macro[] }>("/api/platform/support/macros?all=1").then((r) => {
      if (alive && !r.error) setMacros(r.data?.macros ?? []);
    });
    return () => {
      alive = false;
    };
    // Filters apply on Search; status, assignee and breached apply at once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, assignee, breached]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap gap-2 text-sm">
        <Badge variant="outline">open {counts.OPEN ?? 0}</Badge>
        <Badge variant="outline">waiting on requester {counts.PENDING ?? 0}</Badge>
        <Badge variant="outline">on hold {counts.ON_HOLD ?? 0}</Badge>
        <Badge variant={counts.breached ? "destructive" : "outline"}>past SLA {counts.breached ?? 0}</Badge>
      </div>

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
        <Card>
          <CardHeader>
            <CardTitle>Inbox</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <form
              className="flex flex-wrap gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void fetchPage();
              }}
            >
              <select aria-label="Status" className={selectCls} value={status} onChange={(e) => setStatus(e.target.value)}>
                <option value="ACTIVE">Needs work</option>
                <option value="">All</option>
                {STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {label(s)}
                  </option>
                ))}
              </select>
              <select aria-label="Assignee" className={selectCls} value={assignee} onChange={(e) => setAssignee(e.target.value)}>
                <option value="">Anyone</option>
                <option value="me">Mine</option>
                <option value="none">Unassigned</option>
                {staff
                  .filter((s) => s.id !== viewerId)
                  .map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
              </select>
              <label className="flex items-center gap-1 text-sm">
                <input type="checkbox" checked={breached} onChange={(e) => setBreached(e.target.checked)} /> Past SLA
              </label>
              <Input aria-label="Search tickets" className="max-w-[14rem]" placeholder="#number, subject, person, workspace" value={q} onChange={(e) => setQ(e.target.value)} />
              <Button type="submit" variant="outline">
                Search
              </Button>
              {canWrite && (
                <Button type="button" variant="ghost" onClick={() => setCreating((v) => !v)}>
                  {creating ? "Cancel" : "Log a ticket"}
                </Button>
              )}
            </form>
            {creating && (
              <NewTicketForm
                tenants={tenants}
                onDone={(id) => {
                  setCreating(false);
                  setOpen(id);
                  void fetchPage();
                }}
              />
            )}
            {!rows ? (
              <p className="text-sm text-muted-foreground">Loading…</p>
            ) : rows.length === 0 ? (
              <p className="text-sm text-muted-foreground">No tickets match.</p>
            ) : (
              <ul className="divide-y rounded-md border">
                {rows.map((r) => (
                  <li key={r.id}>
                    <button type="button" className={`w-full p-3 text-left text-sm hover:bg-muted/50 ${open === r.id ? "bg-muted" : ""}`} aria-current={open === r.id} onClick={() => setOpen(r.id)}>
                      <span className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs text-muted-foreground">#{r.number}</span>
                        <span className="font-medium">{r.subject}</span>
                        {r.priority === "URGENT" || r.priority === "HIGH" ? <Badge variant={r.priority === "URGENT" ? "destructive" : "outline"}>{label(r.priority)}</Badge> : null}
                        <SlaBadge sla={r.sla} />
                      </span>
                      <span className="mt-1 block text-xs text-muted-foreground">
                        {label(r.status)} · {CHANNEL_LABEL[r.channel] ?? r.channel} · {r.requester}
                        {r.tenant ? ` · ${r.tenant.name}` : ""} · {r.assignee ? r.assignee.name : "unassigned"} · {when(r.lastMessageAt)}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {next && (
              <Button variant="ghost" size="sm" onClick={() => fetchPage(next)}>
                Load more
              </Button>
            )}
          </CardContent>
        </Card>

        {open ? (
          <TicketView key={open} id={open} canWrite={canWrite} staff={staff} tenants={tenants} macros={macros} onChanged={() => void fetchPage()} />
        ) : (
          <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">Pick a ticket to read and answer it.</p>
        )}
      </div>

      <MacrosCard macros={macros} canWrite={canWrite} onChanged={() => void loadMacros()} />
    </div>
  );
}
