"use client";

import { useCallback, useEffect, useState } from "react";
import { apiGet, apiPatch, apiPost } from "@/lib/client/api";
import { useConfirm } from "@/components/ds/confirm-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { DeletionsTab } from "./deletions-tab";

type Tenant = { id: string; name: string };
type AuditRow = { id: string; at: string; tenantName: string | null; tenantId: string | null; actorType: string; actor: string | null; action: string; targetType: string | null; targetId: string | null; ip: string | null };
type Session = { id: string; staff: string; tenantName: string | null; reason: string; startedAt: string; expiresAt: string; endedAt: string | null; state: "active" | "ended" | "expired"; readOnly: boolean; platformUserId: string };
type Dsr = { id: string; reference: string; type: "EXPORT" | "DELETE"; status: string; subjectName: string; subjectKind: string; tenantId: string | null; receivedAt: string; dueAt: string; overdue: boolean; daysLeft: number; identityVerifiedAt: string | null };
type SignIns = {
  failed: { hours: number; totals: Record<string, number>; accounts: { scope: string; scopeLabel: string; workspace: string | null; who: string; failures: number; lastAt: string | null }[]; topIps: { ip: string | null; failures: number }[] };
  locked: { kind: "PLATFORM" | "TENANT" | "CLIENT"; id: string; who: string; tenantName: string | null; lockedUntil: string | null; failedAttempts: number }[];
  sessions: { ref: string; staff: string; scope: string; issuedAt: string; expiresAt: string; lastSeenAt: string | null; mfaAt: string | null; ip: string | null; userAgent: string | null; current: boolean }[];
};
type DsrExportCopy = { id: string; status: "QUEUED" | "RUNNING" | "READY" | "FAILED" | "EXPIRED"; sizeBytes: number | null; requestedAt: string; completedAt: string | null; expiresAt: string | null; error: string | null; sentAt: string | null; downloadCount: number; lastDownloadedAt: string | null; linkAvailable: boolean };
type DsrDetail = Dsr & { subjectEmail: string | null; erasedAt: string | null; outcome: string | null; actions: { id: string; kind: string; note: string | null; createdAt: string }[]; records: Record<string, unknown[]>; export: DsrExportCopy | null };
const EXPORT_STATUS: Record<DsrExportCopy["status"], string> = { QUEUED: "Queued", RUNNING: "Being built", READY: "Ready", FAILED: "Failed", EXPIRED: "Link expired" };
const kb = (n: number | null) => (n == null ? "" : n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / (1024 * 1024)).toFixed(1)} MB`);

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

const LOCK_KIND: Record<SignIns["locked"][number]["kind"], string> = { PLATFORM: "Console staff", TENANT: "Workspace staff", CLIENT: "Customer" };

/** CON-012: failed sign-ins, lockouts and live console staff sessions. */
function SignInsTab({ canWrite }: { canWrite: boolean }) {
  const [hours, setHours] = useState("24");
  const [data, setData] = useState<SignIns | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(
    () =>
      apiGet<SignIns>(`/api/platform/security/sign-ins?hours=${hours}`).then((res) => {
        if (res.error) setError(res.error.message);
        else {
          setError(null);
          setData(res.data);
        }
      }),
    [hours],
  );
  useEffect(() => {
    void load();
  }, [load]);
  async function unlock(kind: string, id: string, who: string) {
    const reason = prompt(`Lift the sign-in lockout for ${who} now? Say why (recorded in the audit log).`);
    if (!reason) return;
    const res = await apiPost("/api/platform/security/locked-accounts/unlock", { kind, id, reason });
    if (res.error) setError(res.error.message);
    await load();
  }
  async function revoke(ref: string, staff: string) {
    const reason = prompt(`Sign ${staff} out of this session now? Say why (recorded in the audit log).`);
    if (!reason) return;
    const res = await apiPost("/api/platform/sessions/revoke", { handle: ref, reason });
    if (res.error) setError(res.error.message);
    await load();
  }
  const total = data ? Object.values(data.failed.totals).reduce((a, b) => a + b, 0) : 0;
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end gap-3">
        <div className="space-y-1">
          <Label>Failed sign-ins in the last</Label>
          <Select value={hours} onValueChange={setHours}>
            <SelectTrigger className="w-40"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="1">hour</SelectItem>
              <SelectItem value="24">24 hours</SelectItem>
              <SelectItem value="168">7 days</SelectItem>
              <SelectItem value="720">30 days</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <Button variant="outline" onClick={() => void load()}>Refresh</Button>
      </div>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {!data ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : (
        <>
          <section className="space-y-2" aria-labelledby="failed-h">
            <h3 id="failed-h" className="font-medium">Failed sign-ins: {total}</h3>
            <p className="text-sm text-muted-foreground">
              {Object.entries(data.failed.totals).map(([k, v]) => `${k === "platform" ? "Console staff" : k === "tenant-admin" ? "Workspace staff" : k === "tenant-client" ? "Customer portal" : k} ${v}`).join(" · ") || "None."}
              {data.failed.topIps.length > 0 && <> Busiest addresses: {data.failed.topIps.slice(0, 5).map((i) => `${i.ip} (${i.failures})`).join(", ")}.</>}
            </p>
            <div className="rounded-md border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Account</TableHead>
                    <TableHead>Where</TableHead>
                    <TableHead>Workspace</TableHead>
                    <TableHead className="text-right">Failures</TableHead>
                    <TableHead>Last try</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.failed.accounts.map((a, n) => (
                    <TableRow key={n}>
                      <TableCell>{a.who}</TableCell>
                      <TableCell>{a.scopeLabel}</TableCell>
                      <TableCell className="font-mono text-xs">{a.workspace ?? "—"}</TableCell>
                      <TableCell className="text-right tabular-nums">{a.failures}</TableCell>
                      <TableCell className="whitespace-nowrap">{when(a.lastAt)}</TableCell>
                    </TableRow>
                  ))}
                  {data.failed.accounts.length === 0 && (
                    <TableRow>
                      <TableCell colSpan={5} className="text-center text-muted-foreground">No failed sign-ins in this period.</TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </div>
          </section>

          <section className="space-y-2" aria-labelledby="locked-h">
            <h3 id="locked-h" className="font-medium">Locked out now: {data.locked.length}</h3>
            <p className="text-sm text-muted-foreground">After 10 wrong passwords in 15 minutes an account is locked for 15 minutes; it unlocks by itself or when the person resets their password.</p>
            <div className="rounded-md border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Account</TableHead>
                    <TableHead>Kind</TableHead>
                    <TableHead>Workspace</TableHead>
                    <TableHead>Locked until</TableHead>
                    <TableHead />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.locked.map((l) => (
                    <TableRow key={`${l.kind}:${l.id}`}>
                      <TableCell>{l.who}</TableCell>
                      <TableCell>{LOCK_KIND[l.kind]}</TableCell>
                      <TableCell>{l.tenantName ?? "—"}</TableCell>
                      <TableCell className="whitespace-nowrap">{when(l.lockedUntil)}</TableCell>
                      <TableCell>{canWrite && <Button size="sm" variant="outline" onClick={() => void unlock(l.kind, l.id, l.who)}>Unlock</Button>}</TableCell>
                    </TableRow>
                  ))}
                  {data.locked.length === 0 && (
                    <TableRow>
                      <TableCell colSpan={5} className="text-center text-muted-foreground">No account is locked out.</TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </div>
          </section>

          <section className="space-y-2" aria-labelledby="sessions-h">
            <h3 id="sessions-h" className="font-medium">Console staff signed in: {data.sessions.length}</h3>
            <div className="rounded-md border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Staff</TableHead>
                    <TableHead>Device</TableHead>
                    <TableHead>IP</TableHead>
                    <TableHead>Signed in</TableHead>
                    <TableHead>Last seen</TableHead>
                    <TableHead>Two-step</TableHead>
                    <TableHead />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.sessions.map((s) => (
                    <TableRow key={s.ref}>
                      <TableCell>
                        {s.staff}
                        {s.current && <Badge variant="secondary" className="ml-2">This session</Badge>}
                      </TableCell>
                      <TableCell className="max-w-xs truncate text-xs text-muted-foreground" title={s.userAgent ?? undefined}>{s.userAgent ?? "—"}</TableCell>
                      <TableCell className="text-xs">{s.ip ?? "—"}</TableCell>
                      <TableCell className="whitespace-nowrap">{when(s.issuedAt)}</TableCell>
                      <TableCell className="whitespace-nowrap">{when(s.lastSeenAt)}</TableCell>
                      <TableCell className="whitespace-nowrap">{s.mfaAt ? when(s.mfaAt) : "—"}</TableCell>
                      <TableCell>{canWrite && !s.current && <Button size="sm" variant="outline" onClick={() => void revoke(s.ref, s.staff)}>Sign out</Button>}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </section>
        </>
      )}
    </div>
  );
}

type SupportUser = { id: string; name: string; email: string; isOwner: boolean };
const OWNER_DEFAULT = "__owner";

/**
 * Q32: view only by default. A console owner (super admin) can instead start
 * a session that can make changes: it needs a named user to act as and a
 * fresh authenticator code, shows a red banner in the workspace, and every
 * change in it is logged with the session id.
 */
function StartSupportSession({ tenants, onStarted, isSuperAdmin }: { tenants: Tenant[]; onStarted: () => void; isSuperAdmin: boolean }) {
  const [tenantId, setTenantId] = useState("");
  const [reason, setReason] = useState("");
  const [minutes, setMinutes] = useState("30");
  const [mode, setMode] = useState<"view" | "edit">("view");
  const [users, setUsers] = useState<SupportUser[]>([]);
  const [targetUserId, setTargetUserId] = useState(OWNER_DEFAULT);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [confirm, confirmDialog] = useConfirm();
  const editing = mode === "edit";

  useEffect(() => {
    let live = true;
    if (!tenantId) return;
    void apiGet<SupportUser[]>(`/api/platform/impersonations/users?tenantId=${encodeURIComponent(tenantId)}`).then((res) => {
      if (live) setUsers(res.data ?? []);
    });
    return () => {
      live = false;
    };
  }, [tenantId]);

  async function start() {
    const target = targetUserId === OWNER_DEFAULT ? undefined : targetUserId;
    if (editing) {
      const who = users.find((u) => u.id === target)?.name ?? "this user";
      const ok = await confirm({
        title: "Start a support session that can make changes?",
        description: `You will act as ${who}. The owners are told, the workspace shows a red banner, and every change is logged under your name with this session's id. You'll be asked for a fresh authenticator code.`,
        confirmLabel: "Start, can make changes",
        destructive: true,
      });
      if (!ok) return;
    }
    setBusy(true);
    setMsg(null);
    const res = await apiPost<{ ownersNotified?: number }>("/api/platform/impersonations", { tenantId, reason, minutes: Number(minutes), readOnly: !editing, ...(target ? { targetUserId: target } : {}) });
    setBusy(false);
    if (res.error) return setMsg({ ok: false, text: res.error.message });
    setMsg({ ok: true, text: `Support session recorded${editing ? " (can make changes)" : ""}. ${res.data?.ownersNotified ? `${res.data.ownersNotified} owner(s) told.` : "The workspace has no active owner to tell."}` });
    setReason("");
    setMode("view");
    onStarted();
  }
  return (
    <div className="space-y-3 rounded-md border p-4">
      {confirmDialog}
      <p className="text-sm font-medium">Record a support session</p>
      <p className="text-sm text-muted-foreground">The workspace owners get an in-app message and an e-mail saying who is looking, why and until when. View only unless a console owner chooses otherwise.</p>
      <div className="grid gap-3 md:grid-cols-4">
        <div className="space-y-1">
          <Label>Workspace</Label>
          <Select
            value={tenantId}
            onValueChange={(v) => {
              setTenantId(v);
              setUsers([]);
              setTargetUserId(OWNER_DEFAULT);
            }}
          >
            <SelectTrigger><SelectValue placeholder="Choose" /></SelectTrigger>
            <SelectContent>
              {tenants.map((t) => (
                <SelectItem key={t.id} value={t.id}>{t.name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1 md:col-span-2">
          <Label htmlFor="imp-reason">Reason (ticket, what you will check)</Label>
          <Input id="imp-reason" value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} placeholder="Ticket 1234: closing totals look wrong" />
        </div>
        <div className="space-y-1">
          <Label>For</Label>
          <Select value={minutes} onValueChange={setMinutes}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="10">10 minutes</SelectItem>
              <SelectItem value="15">15 minutes</SelectItem>
              <SelectItem value="30">30 minutes</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1 md:col-span-2">
          <Label>{editing ? "Act as (required)" : "View as"}</Label>
          <Select value={targetUserId} onValueChange={setTargetUserId} disabled={!tenantId}>
            <SelectTrigger><SelectValue placeholder="Choose a user" /></SelectTrigger>
            <SelectContent>
              {!editing && <SelectItem value={OWNER_DEFAULT}>The first owner</SelectItem>}
              {users.map((u) => (
                <SelectItem key={u.id} value={u.id}>{u.name}{u.isOwner ? " (owner)" : ""} · {u.email}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {isSuperAdmin && (
          <div className="space-y-1 md:col-span-2">
            <Label>Access</Label>
            <Select
              value={mode}
              onValueChange={(v) => {
                setMode(v as "view" | "edit");
                if (v === "edit" && targetUserId === OWNER_DEFAULT) setTargetUserId("");
                if (v === "view" && !targetUserId) setTargetUserId(OWNER_DEFAULT);
              }}
            >
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="view">View only (default)</SelectItem>
                <SelectItem value="edit">Can make changes (console owners only)</SelectItem>
              </SelectContent>
            </Select>
          </div>
        )}
      </div>
      {editing && (
        <p role="alert" className="rounded-md border border-red-600/40 bg-red-50 p-3 text-sm text-red-900 dark:bg-red-950 dark:text-red-100">
          Changes are made in the chosen user&apos;s name and logged under yours with this session&apos;s id. The workspace shows a red banner. Only do what the ticket asks.
        </p>
      )}
      <Button
        variant={editing ? "destructive" : "default"}
        disabled={busy || !tenantId || reason.trim().length < 10 || (editing && (!targetUserId || targetUserId === OWNER_DEFAULT))}
        onClick={() => void start()}
      >
        {editing ? "Start (can make changes)" : "Start (view only)"}
      </Button>
      {msg && <p role={msg.ok ? "status" : "alert"} className={msg.ok ? "text-sm text-emerald-700 dark:text-emerald-400" : "text-sm text-destructive"}>{msg.text}</p>}
    </div>
  );
}

function Impersonations({ canWrite, tenants, meId, isSuperAdmin }: { canWrite: boolean; tenants: Tenant[]; meId: string; isSuperAdmin: boolean }) {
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
  // ID-008: open the workspace in this browser (single-use, 60 s hand-off; the session ends with this row).
  async function open(id: string) {
    setError(null);
    const res = await apiPost<{ url: string }>(`/api/platform/impersonations/${id}/open`, {});
    if (res.error || !res.data) return setError(res.error?.message ?? "Couldn't open the workspace.");
    window.open(res.data.url, "_blank", "noopener");
  }
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">Support &ldquo;view as workspace&rdquo; sessions: who, which workspace, why, and for how long (30 minutes at most, view only by default). Open the workspace from your own active session: it opens in a new tab with a banner, ends when this session stops or runs out, and everything done in it is logged under your name.</p>
      {canWrite && <StartSupportSession tenants={tenants} isSuperAdmin={isSuperAdmin} onStarted={() => void load()} />}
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
                  {!r.readOnly && <Badge variant="destructive" className="ml-1">can change</Badge>}
                </TableCell>
                <TableCell className="whitespace-nowrap space-x-2">
                  {canWrite && r.state === "active" && r.platformUserId === meId && <Button size="sm" onClick={() => void open(r.id)}>Open workspace</Button>}
                  {canWrite && r.state !== "ended" && <Button size="sm" variant="outline" onClick={() => void stop(r.id)}>Stop</Button>}
                </TableCell>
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
  const [eraseRef, setEraseRef] = useState("");
  const [exportLink, setExportLink] = useState<{ url: string; expiresAt: string } | null>(null);
  const [confirm, confirmDialog] = useConfirm();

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
    else {
      setOpen(res.data);
      setExportLink(null);
    }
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

  // Q4: anonymise the person's records (names, e-mails, phones); financial, ledger and audit rows stay.
  async function erase() {
    if (!open) return;
    const ok = await confirm({
      title: `Erase ${open.subjectName}'s personal data?`,
      description: (
        <>
          Names, e-mail addresses and phone numbers on the records found are blanked (staff, customers, customer team members and drivers, fleet drivers, transporter portal members, party contacts), and those logins are switched off and signed out. Their stored KYC documents and photos are deleted. Invoices, payments, ledger journals, fuel records and the audit log are kept. This can&apos;t be undone.
        </>
      ),
      confirmLabel: "Erase personal data",
      destructive: true,
    });
    if (!ok) return;
    setPending(true);
    setError(null);
    const res = await apiPost<{ erased: Record<string, number> }>(`/api/platform/dsr/${open.id}/erase`, { confirm: eraseRef.trim(), ...(note.trim() ? { note: note.trim() } : {}) });
    setPending(false);
    // step_up_required opens the authenticator prompt; erase again after.
    if (res.error) return void (res.error.code !== "step_up_required" && setError(res.error.message));
    setEraseRef("");
    setNote("");
    await Promise.all([load(), show(open.id)]);
  }

  // Q4 follow-up: the copy of the data is built automatically; staff rebuild it, e-mail the signed link or copy it.
  async function exportAction(action: "build" | "send" | "link") {
    if (!open) return;
    if (action === "send") {
      const ok = await confirm({
        title: `E-mail the download link to ${open.subjectEmail ?? "the person"}?`,
        description: <>Anyone with the link can download {open.subjectName}&apos;s data until it expires. Send it only to the address you checked with their identity.</>,
        confirmLabel: "Send link",
      });
      if (!ok) return;
    }
    setPending(true);
    setError(null);
    const res = await apiPost<{ url?: string; expiresAt?: string }>(`/api/platform/dsr/${open.id}/export`, { action });
    setPending(false);
    // step_up_required opens the authenticator prompt; try again after.
    if (res.error) return void (res.error.code !== "step_up_required" && setError(res.error.message));
    if (action === "link" && res.data?.url && res.data.expiresAt) {
      setExportLink({ url: res.data.url, expiresAt: res.data.expiresAt });
      return;
    }
    await Promise.all([load(), show(open.id)]);
  }

  const closed = open && (open.status === "COMPLETED" || open.status === "REJECTED");
  const found = open ? Object.entries(open.records).filter(([, v]) => v.length).map(([k, v]) => `${v.length} ${k.replace(/([A-Z])/g, " $1").toLowerCase()}`) : [];

  return (
    <div className="space-y-4">
      {confirmDialog}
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
            {open.erasedAt ? <p>Personal data erased {when(open.erasedAt)}. Financial, ledger and audit records were kept.</p> : null}
            {open.type === "EXPORT" && (
              <div className="space-y-2 rounded-md border p-3">
                <p className="font-medium">Copy of the data</p>
                {!open.export ? (
                  <p className="text-muted-foreground">Built automatically once work has started and their identity is checked: a ZIP with data.json and CSV files, opened by a signed link that works for 7 days.</p>
                ) : (
                  <p>
                    <Badge variant={open.export.status === "FAILED" ? "destructive" : open.export.status === "READY" ? "default" : "secondary"}>{EXPORT_STATUS[open.export.status]}</Badge>{" "}
                    {open.export.completedAt ? `built ${when(open.export.completedAt)} (${kb(open.export.sizeBytes)})` : `asked ${when(open.export.requestedAt)}`}
                    {open.export.expiresAt ? ` · link works until ${when(open.export.expiresAt)}` : ""}
                    {open.export.sentAt ? ` · e-mailed ${when(open.export.sentAt)}` : ""}
                    {open.export.downloadCount ? ` · downloaded ${open.export.downloadCount} time(s), last ${when(open.export.lastDownloadedAt)}` : ""}
                    {open.export.error ? <span className="block text-destructive">{open.export.error}</span> : null}
                  </p>
                )}
                {canWrite && open.status === "IN_PROGRESS" && open.identityVerifiedAt && (
                  <div className="flex flex-wrap gap-2">
                    {open.export?.linkAvailable && (
                      <>
                        <Button size="sm" onClick={() => void exportAction("send")} disabled={pending || !open.subjectEmail} title={open.subjectEmail ? undefined : "No e-mail on this request: copy the link instead"}>
                          E-mail link to the person
                        </Button>
                        <Button size="sm" variant="outline" onClick={() => void exportAction("link")} disabled={pending}>Show link</Button>
                        <Button size="sm" variant="outline" asChild>
                          <a href={`/api/platform/dsr/${open.id}/export/download?e=${encodeURIComponent(open.export.id)}`}>Download</a>
                        </Button>
                      </>
                    )}
                    {open.export?.status !== "QUEUED" && open.export?.status !== "RUNNING" && (
                      <Button size="sm" variant="ghost" onClick={() => void exportAction("build")} disabled={pending}>{open.export ? "Build again" : "Build now"}</Button>
                    )}
                    {(open.export?.status === "QUEUED" || open.export?.status === "RUNNING") && (
                      <Button size="sm" variant="ghost" onClick={() => void show(open.id)} disabled={pending}>Refresh</Button>
                    )}
                  </div>
                )}
                {exportLink && (
                  <div className="space-y-1">
                    <Label htmlFor="d-export-link">Signed link (works until {when(exportLink.expiresAt)})</Label>
                    <Input id="d-export-link" readOnly className="font-mono text-xs" value={exportLink.url} onFocus={(e) => e.currentTarget.select()} />
                  </div>
                )}
              </div>
            )}
            {canWrite && open.type === "DELETE" && open.status === "IN_PROGRESS" && open.identityVerifiedAt && (
              <div className="space-y-2 rounded-md border border-destructive/40 p-3">
                <p className="font-medium">Erase personal data</p>
                <p className="text-muted-foreground">Blanks names, e-mails and phones on the records found (including customer team members and drivers, transporter portal members and party contacts), deletes their stored KYC documents and photos, and switches those logins off. Record ids, invoices, payments, ledger, fuel records and the audit log are kept. Workspace owners must hand over ownership first.</p>
                <div className="flex flex-wrap items-end gap-2">
                  <div className="space-y-1">
                    <Label htmlFor="d-erase-ref">Type {open.reference} to confirm</Label>
                    <Input id="d-erase-ref" className="w-56 font-mono" value={eraseRef} onChange={(e) => setEraseRef(e.target.value)} autoComplete="off" />
                  </div>
                  <Button size="sm" variant="destructive" onClick={() => void erase()} disabled={pending || eraseRef.trim() !== open.reference}>
                    Erase personal data
                  </Button>
                </div>
              </div>
            )}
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

export function SecurityAuditPanel({ tenants, canWrite, meId, isSuperAdmin = false }: { tenants: Tenant[]; canWrite: boolean; meId: string; isSuperAdmin?: boolean }) {
  return (
    <Tabs defaultValue="audit">
      <TabsList>
        <TabsTrigger value="audit">Audit log</TabsTrigger>
        <TabsTrigger value="impersonation">Support sessions</TabsTrigger>
        <TabsTrigger value="dsr">Data requests</TabsTrigger>
        <TabsTrigger value="sign-ins">Sign-ins</TabsTrigger>
        <TabsTrigger value="deletions">Workspace deletions</TabsTrigger>
      </TabsList>
      <TabsContent value="audit" className="pt-4">
        <AuditLog tenants={tenants} />
      </TabsContent>
      <TabsContent value="impersonation" className="pt-4">
        <Impersonations canWrite={canWrite} tenants={tenants} meId={meId} isSuperAdmin={isSuperAdmin} />
      </TabsContent>
      <TabsContent value="dsr" className="pt-4">
        <DataRequests tenants={tenants} canWrite={canWrite} />
      </TabsContent>
      <TabsContent value="sign-ins" className="pt-4">
        <SignInsTab canWrite={canWrite} />
      </TabsContent>
      <TabsContent value="deletions" className="pt-4">
        <DeletionsTab canWrite={canWrite} />
      </TabsContent>
    </Tabs>
  );
}
