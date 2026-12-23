"use client";

import { useCallback, useEffect, useState } from "react";
import { apiGet, apiPatch, apiPost } from "@/lib/client/api";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";

type Tenant = { id: string; name: string };
type AuditRow = { id: string; at: string; tenantName: string | null; tenantId: string | null; actorType: string; actor: string | null; action: string; targetType: string | null; targetId: string | null; ip: string | null };
type Session = { id: string; staff: string; tenantName: string | null; reason: string; startedAt: string; expiresAt: string; endedAt: string | null; state: "active" | "ended" | "expired"; readOnly: boolean };
type Dsr = { id: string; reference: string; type: "EXPORT" | "DELETE"; status: string; subjectName: string; subjectKind: string; tenantId: string | null; receivedAt: string; dueAt: string; overdue: boolean; daysLeft: number; identityVerifiedAt: string | null };
type DsrDetail = Dsr & { outcome: string | null; actions: { id: string; kind: string; note: string | null; createdAt: string }[]; records: Record<string, unknown[]> };

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString("en-NG", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "—");
const ANY = "__any";
const STATUS_LABEL: Record<string, string> = { RECEIVED: "Received", IN_PROGRESS: "In progress", COMPLETED: "Completed", REJECTED: "Rejected" };
const KIND_LABEL: Record<string, string> = { TENANT_USER: "Staff of a workspace", CLIENT: "Customer", DRIVER: "Driver", PLATFORM_USER: "OpsTrack staff", LEAD: "Lead / demo request", OTHER: "Someone else" };

function useTenantName(tenants: Tenant[]) {
  return (id: string | null) => (id ? (tenants.find((t) => t.id === id)?.name ?? id) : "OpsTrack (platform)");
}

type AuditPage = { data: AuditRow[] | null; error: { message: string } | null; meta?: { nextCursor: string | null } };
// Plain fetch: the envelope's meta carries the next cursor.
const fetchAuditPage = async (qs: string): Promise<AuditPage> => (await fetch(`/api/platform/audit-log?${qs}`, { credentials: "same-origin" })).json();

function AuditLog({ tenants }: { tenants: Tenant[] }) {
  const [f, setF] = useState({ actor: "", tenantId: "", action: "", from: "", to: "" });
  const [rows, setRows] = useState<AuditRow[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const qs = (extra: Record<string, string> = {}) => new URLSearchParams(Object.fromEntries(Object.entries({ ...f, ...extra }).filter(([, v]) => v))).toString();

  const apply = (body: AuditPage, after?: string) => {
    setLoading(false);
    if (body.error) return setError(body.error.message);
    setRows((r) => (after ? [...r, ...(body.data ?? [])] : (body.data ?? [])));
    setCursor(body.meta?.nextCursor ?? null);
  };
  async function load(after?: string) {
    setLoading(true);
    setError(null);
    apply(await fetchAuditPage(qs(after ? { cursor: after } : {})), after);
  }
  // First page on mount; filters apply on "Apply".
  useEffect(() => {
    void fetchAuditPage("").then((body) => apply(body));
  }, []);

  return (
    <div className="space-y-4">
      <div className="grid gap-3 md:grid-cols-6">
        <div className="space-y-1 md:col-span-2">
          <Label htmlFor="a-actor">Who (e-mail or id)</Label>
          <Input id="a-actor" value={f.actor} onChange={(e) => setF({ ...f, actor: e.target.value })} placeholder="name@example.com" />
        </div>
        <div className="space-y-1">
          <Label>Workspace</Label>
          <Select value={f.tenantId || ANY} onValueChange={(v) => setF({ ...f, tenantId: v === ANY ? "" : v })}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value={ANY}>All</SelectItem>
              <SelectItem value="PLATFORM">OpsTrack (platform)</SelectItem>
              {tenants.map((t) => (
                <SelectItem key={t.id} value={t.id}>{t.name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1">
          <Label htmlFor="a-action">Action starts with</Label>
          <Input id="a-action" value={f.action} onChange={(e) => setF({ ...f, action: e.target.value })} placeholder="auth." />
        </div>
        <div className="space-y-1">
          <Label htmlFor="a-from">From</Label>
          <Input id="a-from" type="date" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} />
        </div>
        <div className="space-y-1">
          <Label htmlFor="a-to">To</Label>
          <Input id="a-to" type="date" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} />
        </div>
      </div>
      <div className="flex gap-2">
        <Button onClick={() => void load()} disabled={loading}>Apply filters</Button>
        <Button variant="outline" asChild>
          <a href={`/api/platform/audit-log/export?${qs()}`}>Download CSV</a>
        </Button>
      </div>
      {error && <p className="text-sm text-destructive">{error}</p>}
      <div className="rounded-md border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>When</TableHead>
              <TableHead>Workspace</TableHead>
              <TableHead>Who</TableHead>
              <TableHead>Action</TableHead>
              <TableHead>On</TableHead>
              <TableHead>IP</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => (
              <TableRow key={r.id}>
                <TableCell className="whitespace-nowrap">{when(r.at)}</TableCell>
                <TableCell>{r.tenantName ?? (r.tenantId ? r.tenantId : "Platform")}</TableCell>
                <TableCell>{r.actor ?? r.actorType.toLowerCase()}</TableCell>
                <TableCell className="font-mono text-xs">{r.action}</TableCell>
                <TableCell className="text-xs text-muted-foreground">{r.targetType ? `${r.targetType}${r.targetId ? ` ${r.targetId.slice(0, 10)}` : ""}` : "—"}</TableCell>
                <TableCell className="text-xs">{r.ip ?? "—"}</TableCell>
              </TableRow>
            ))}
            {!rows.length && !loading && (
              <TableRow>
                <TableCell colSpan={6} className="text-center text-muted-foreground">Nothing matches these filters.</TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </div>
      {cursor && (
        <Button variant="outline" onClick={() => void load(cursor)} disabled={loading}>Load more</Button>
      )}
    </div>
  );
}

function Impersonations({ canWrite }: { canWrite: boolean }) {
  const [rows, setRows] = useState<Session[]>([]);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(
    () =>
      apiGet<Session[]>("/api/platform/impersonations").then((res) => {
        if (res.error) setError(res.error.message);
        else setRows(res.data ?? []);
      }),
    [],
  );
  useEffect(() => {
    void load();
  }, [load]);
  async function stop(id: string) {
    const res = await apiPost(`/api/platform/impersonations/${id}/end`, {});
    if (res.error) setError(res.error.message);
    await load();
  }
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">Support &ldquo;view as workspace&rdquo; sessions: who, which workspace, why, and for how long (30 minutes at most, read-only by default). The view-as sign-in itself is not switched on yet; this log is ready for it.</p>
      {error && <p className="text-sm text-destructive">{error}</p>}
      <div className="rounded-md border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Staff</TableHead>
              <TableHead>Workspace</TableHead>
              <TableHead>Reason</TableHead>
              <TableHead>Started</TableHead>
              <TableHead>Ended</TableHead>
              <TableHead>State</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => (
              <TableRow key={r.id}>
                <TableCell>{r.staff}</TableCell>
                <TableCell>{r.tenantName ?? "—"}</TableCell>
                <TableCell className="max-w-xs truncate" title={r.reason}>{r.reason}</TableCell>
                <TableCell className="whitespace-nowrap">{when(r.startedAt)}</TableCell>
                <TableCell className="whitespace-nowrap">{r.endedAt ? when(r.endedAt) : `until ${when(r.expiresAt)}`}</TableCell>
                <TableCell>
                  <Badge variant={r.state === "active" ? "default" : "secondary"}>{r.state}</Badge>
                </TableCell>
                <TableCell>{canWrite && r.state !== "ended" && <Button size="sm" variant="outline" onClick={() => void stop(r.id)}>Stop</Button>}</TableCell>
              </TableRow>
            ))}
            {!rows.length && (
              <TableRow>
                <TableCell colSpan={7} className="text-center text-muted-foreground">No support sessions recorded.</TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}

const EMPTY_DSR = { type: "EXPORT", tenantId: "", subjectName: "", subjectEmail: "", subjectPhone: "", subjectKind: "TENANT_USER", receivedAt: "", details: "" };

function DataRequests({ tenants, canWrite }: { tenants: Tenant[]; canWrite: boolean }) {
  const tenantName = useTenantName(tenants);
  const [rows, setRows] = useState<Dsr[]>([]);
  const [open, setOpen] = useState<DsrDetail | null>(null);
  const [form, setForm] = useState(EMPTY_DSR);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const load = useCallback(
    () =>
      apiGet<Dsr[]>("/api/platform/dsr").then((res) => {
        if (res.error) setError(res.error.message);
        else setRows(res.data ?? []);
      }),
    [],
  );
  useEffect(() => {
    void load();
  }, [load]);

  async function show(id: string) {
    const res = await apiGet<DsrDetail>(`/api/platform/dsr/${id}`);
    if (res.error) setError(res.error.message);
    else setOpen(res.data);
  }

  async function create() {
    setPending(true);
    setError(null);
    const body = Object.fromEntries(Object.entries(form).filter(([, v]) => v !== ""));
    if (body.receivedAt) body.receivedAt = new Date(`${body.receivedAt}T09:00:00`).toISOString();
    const res = await apiPost<Dsr>("/api/platform/dsr", body);
    setPending(false);
    if (res.error) return setError(res.error.message);
    setForm(EMPTY_DSR);
    await load();
    if (res.data) await show(res.data.id);
  }

  async function act(action: string) {
    if (!open) return;
    setPending(true);
    setError(null);
    const res = await apiPatch(`/api/platform/dsr/${open.id}`, action === "start" ? { action } : { action, note });
    setPending(false);
    if (res.error) return setError(res.error.message);
    setNote("");
    await Promise.all([load(), show(open.id)]);
  }

  const closed = open && (open.status === "COMPLETED" || open.status === "REJECTED");
  const found = open ? Object.entries(open.records).filter(([, v]) => v.length).map(([k, v]) => `${v.length} ${k.replace(/([A-Z])/g, " $1").toLowerCase()}`) : [];

  return (
    <div className="space-y-4">
      {error && <p className="text-sm text-destructive">{error}</p>}
      <div className="rounded-md border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Reference</TableHead>
              <TableHead>Request</TableHead>
              <TableHead>Person</TableHead>
              <TableHead>Workspace</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Due</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => (
              <TableRow key={r.id} className="cursor-pointer" onClick={() => void show(r.id)}>
                <TableCell className="font-mono text-xs">{r.reference}</TableCell>
                <TableCell>{r.type === "EXPORT" ? "Copy of data" : "Delete data"}</TableCell>
                <TableCell>{r.subjectName}</TableCell>
                <TableCell>{tenantName(r.tenantId)}</TableCell>
                <TableCell>{STATUS_LABEL[r.status] ?? r.status}</TableCell>
                <TableCell className="whitespace-nowrap">
                  {when(r.dueAt)}{" "}
                  {r.overdue ? <Badge variant="destructive">overdue</Badge> : r.status === "RECEIVED" || r.status === "IN_PROGRESS" ? <span className="text-xs text-muted-foreground">({r.daysLeft} days left)</span> : null}
                </TableCell>
              </TableRow>
            ))}
            {!rows.length && (
              <TableRow>
                <TableCell colSpan={6} className="text-center text-muted-foreground">No requests yet.</TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </div>

      {open && (
        <Card className="shadow-xs">
          <CardHeader>
            <CardTitle className="text-base">{open.reference}: {open.type === "EXPORT" ? "copy of data" : "delete data"} for {open.subjectName}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <p>
              {KIND_LABEL[open.subjectKind] ?? open.subjectKind} · {tenantName(open.tenantId)} · received {when(open.receivedAt)} · due {when(open.dueAt)} · identity {open.identityVerifiedAt ? `checked ${when(open.identityVerifiedAt)}` : "not checked yet"}
            </p>
            <p className="text-muted-foreground">Records found: {found.length ? found.join(", ") : "none matching the e-mail or phone given"}.</p>
            <ol className="space-y-1 border-l pl-4">
              {open.actions.map((a) => (
                <li key={a.id}>
                  <span className="text-muted-foreground">{when(a.createdAt)}</span> · {a.kind.replace("_", " ")}{a.note ? `: ${a.note}` : ""}
                </li>
              ))}
            </ol>
            {canWrite && (
              <div className="space-y-2">
                <Textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder={closed ? "Add a note" : "How you checked their identity, what you sent or deleted, or why you are refusing"} />
                <div className="flex flex-wrap gap-2">
                  {open.status === "RECEIVED" && <Button size="sm" onClick={() => void act("start")} disabled={pending}>Start work</Button>}
                  {!closed && !open.identityVerifiedAt && <Button size="sm" variant="outline" onClick={() => void act("verify")} disabled={pending || !note}>Identity checked</Button>}
                  {open.status === "IN_PROGRESS" && <Button size="sm" onClick={() => void act("complete")} disabled={pending || !note || !open.identityVerifiedAt}>Mark completed</Button>}
                  {!closed && <Button size="sm" variant="destructive" onClick={() => void act("reject")} disabled={pending || !note}>Refuse</Button>}
                  <Button size="sm" variant="ghost" onClick={() => void act("note")} disabled={pending || !note}>Add note</Button>
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {canWrite && (
        <Card className="shadow-xs">
          <CardHeader>
            <CardTitle className="text-base">Log a new request</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-3 md:grid-cols-3">
            <div className="space-y-1">
              <Label>They want</Label>
              <Select value={form.type} onValueChange={(v) => setForm({ ...form, type: v })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="EXPORT">A copy of their data</SelectItem>
                  <SelectItem value="DELETE">Their data deleted</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label>Who they are</Label>
              <Select value={form.subjectKind} onValueChange={(v) => setForm({ ...form, subjectKind: v })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {Object.entries(KIND_LABEL).map(([k, v]) => (
                    <SelectItem key={k} value={k}>{v}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label>Workspace</Label>
              <Select value={form.tenantId || ANY} onValueChange={(v) => setForm({ ...form, tenantId: v === ANY ? "" : v })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={ANY}>None (OpsTrack&apos;s own data)</SelectItem>
                  {tenants.map((t) => (
                    <SelectItem key={t.id} value={t.id}>{t.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="d-name">Full name</Label>
              <Input id="d-name" value={form.subjectName} onChange={(e) => setForm({ ...form, subjectName: e.target.value })} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="d-email">E-mail</Label>
              <Input id="d-email" type="email" value={form.subjectEmail} onChange={(e) => setForm({ ...form, subjectEmail: e.target.value })} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="d-phone">Phone</Label>
              <Input id="d-phone" value={form.subjectPhone} onChange={(e) => setForm({ ...form, subjectPhone: e.target.value })} placeholder="+234…" />
            </div>
            <div className="space-y-1">
              <Label htmlFor="d-received">Received on</Label>
              <Input id="d-received" type="date" value={form.receivedAt} onChange={(e) => setForm({ ...form, receivedAt: e.target.value })} />
            </div>
            <div className="space-y-1 md:col-span-2">
              <Label htmlFor="d-details">What they asked</Label>
              <Textarea id="d-details" value={form.details} onChange={(e) => setForm({ ...form, details: e.target.value })} />
            </div>
            <div className="md:col-span-3">
              <Button onClick={() => void create()} disabled={pending || !form.subjectName || (!form.subjectEmail && !form.subjectPhone)}>Log request (due in 30 days)</Button>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

export function SecurityAuditPanel({ tenants, canWrite }: { tenants: Tenant[]; canWrite: boolean }) {
  return (
    <Tabs defaultValue="audit">
      <TabsList>
        <TabsTrigger value="audit">Audit log</TabsTrigger>
        <TabsTrigger value="impersonation">Support sessions</TabsTrigger>
        <TabsTrigger value="dsr">Data requests</TabsTrigger>
      </TabsList>
      <TabsContent value="audit" className="pt-4">
        <AuditLog tenants={tenants} />
      </TabsContent>
      <TabsContent value="impersonation" className="pt-4">
        <Impersonations canWrite={canWrite} />
      </TabsContent>
      <TabsContent value="dsr" className="pt-4">
        <DataRequests tenants={tenants} canWrite={canWrite} />
      </TabsContent>
    </Tabs>
  );
}
