"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { apiDelete, apiGet, apiPatch, apiPost } from "@/lib/client/api";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { EmptyState, StatusBadge, useConfirm } from "@/components/ds";

/**
 * ARCH-014: outbound webhooks screen, shared by the workspace (owner) and the
 * console. `apiBase` is /api/tenant/webhooks or /api/platform/webhooks; both
 * answer the same shapes. Secrets are shown once, in a dialog, after create
 * or rotate.
 */

type EventOption = { type: string; label: string };
type Endpoint = {
  id: string;
  url: string;
  description: string | null;
  events: string[];
  status: "ACTIVE" | "PAUSED" | "DISABLED";
  secretHint: string;
  previousSecretExpiresAt: string | null;
  consecutiveFailures: number;
  disabledReason: string | null;
  lastDeliveryAt: string | null;
  lastSuccessAt: string | null;
  last7Days: { pending: number; delivered: number; failed: number };
};
type DeliveryRow = {
  id: string;
  endpointId: string;
  url: string;
  eventId: string;
  eventType: string;
  status: "PENDING" | "DELIVERED" | "FAILED";
  attempts: number;
  nextAttemptAt: string;
  lastStatusCode: number | null;
  lastError: string | null;
  replayCount: number;
  createdAt: string;
};
type Attempt = { id: string; number: number; trigger: string; ok: boolean; statusCode: number | null; durationMs: number | null; responseBody: string | null; error: string | null; requestedAt: string };
type DeliveryDetail = DeliveryRow & { body: string; deliveredAt: string | null; endpoint: { id: string; url: string; status: string }; log: Attempt[] };
type Outcome = { ok: boolean; statusCode: number | null; error: string | null; status: string; attempt: number } | null;

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString("en-NG", { dateStyle: "medium", timeStyle: "short" }) : "never");
const selectCls = "h-9 rounded-md border bg-background px-2 text-sm";
const ALL = "*";

function outcomeText(o: Outcome): string {
  if (!o) return "Nothing was sent.";
  if (o.ok) return `Delivered (HTTP ${o.statusCode}).`;
  return `Not delivered: ${o.error ?? (o.statusCode ? `HTTP ${o.statusCode}` : "no answer")}.`;
}

function EventPicker({ options, value, onChange, idPrefix }: { options: EventOption[]; value: string[]; onChange: (v: string[]) => void; idPrefix: string }) {
  const all = value.includes(ALL);
  const toggle = (t: string, on: boolean) => onChange(on ? [...value.filter((v) => v !== ALL), t] : value.filter((v) => v !== t));
  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium">Events</legend>
      <div className="flex items-center gap-2">
        <Checkbox id={`${idPrefix}-all`} checked={all} onCheckedChange={(c) => onChange(c === true ? [ALL] : [])} />
        <Label htmlFor={`${idPrefix}-all`} className="font-normal">
          Every event (including ones added later)
        </Label>
      </div>
      {!all && (
        <div className="grid gap-2 sm:grid-cols-2">
          {options.map((o) => (
            <div key={o.type} className="flex items-start gap-2">
              <Checkbox id={`${idPrefix}-${o.type}`} checked={value.includes(o.type)} onCheckedChange={(c) => toggle(o.type, c === true)} />
              <Label htmlFor={`${idPrefix}-${o.type}`} className="flex flex-col items-start gap-0 font-normal">
                <code className="text-xs">{o.type}</code>
                <span className="text-xs text-muted-foreground">{o.label}</span>
              </Label>
            </div>
          ))}
        </div>
      )}
    </fieldset>
  );
}

function EndpointForm({
  options,
  initial,
  submitLabel,
  onSubmit,
  onCancel,
  idPrefix,
}: {
  options: EventOption[];
  initial?: { url: string; description: string; events: string[] };
  submitLabel: string;
  onSubmit: (v: { url: string; description: string; events: string[] }) => Promise<boolean>;
  onCancel?: () => void;
  idPrefix: string;
}) {
  const [url, setUrl] = useState(initial?.url ?? "");
  const [description, setDescription] = useState(initial?.description ?? "");
  const [events, setEvents] = useState<string[]>(initial?.events ?? []);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!url.trim()) return void toast.error("Enter the endpoint URL.");
    if (!events.length) return void toast.error("Pick at least one event.");
    setBusy(true);
    const done = await onSubmit({ url: url.trim(), description: description.trim(), events });
    setBusy(false);
    if (done && !initial) {
      setUrl("");
      setDescription("");
      setEvents([]);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1">
          <Label htmlFor={`${idPrefix}-url`}>Endpoint URL</Label>
          <Input id={`${idPrefix}-url`} type="url" inputMode="url" placeholder="https://example.com/webhooks/opstrack" value={url} onChange={(e) => setUrl(e.target.value)} required />
        </div>
        <div className="space-y-1">
          <Label htmlFor={`${idPrefix}-desc`}>Description (optional)</Label>
          <Input id={`${idPrefix}-desc`} maxLength={200} placeholder="ERP sync" value={description} onChange={(e) => setDescription(e.target.value)} />
        </div>
      </div>
      <EventPicker options={options} value={events} onChange={setEvents} idPrefix={idPrefix} />
      <div className="flex gap-2">
        <Button type="submit" disabled={busy}>
          {busy ? "Saving…" : submitLabel}
        </Button>
        {onCancel && (
          <Button type="button" variant="outline" onClick={onCancel}>
            Cancel
          </Button>
        )}
      </div>
    </form>
  );
}

function SecretDialog({ secret, onClose }: { secret: { value: string; note: string } | null; onClose: () => void }) {
  return (
    <Dialog open={secret !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Signing secret</DialogTitle>
          <DialogDescription>{secret?.note} Copy it now: it is not shown again.</DialogDescription>
        </DialogHeader>
        <code className="block rounded-md border bg-muted p-3 text-sm break-all" aria-label="Signing secret">
          {secret?.value}
        </code>
        <DialogFooter>
          <Button
            variant="outline"
            onClick={() => {
              if (!secret) return;
              navigator.clipboard?.writeText(secret.value).then(
                () => toast.success("Secret copied."),
                () => toast.error("Couldn't copy. Select the text and copy it."),
              );
            }}
          >
            Copy
          </Button>
          <Button onClick={onClose}>I&apos;ve stored it</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function DeliveryPanel({ apiBase, id, canWrite, onChanged, onClose }: { apiBase: string; id: string; canWrite: boolean; onChanged: () => void; onClose: () => void }) {
  const [d, setD] = useState<DeliveryDetail | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    const r = await apiGet<{ delivery: DeliveryDetail }>(`${apiBase}/deliveries/${id}`);
    if (r.error || !r.data) return void toast.error(r.error?.message ?? "Something went wrong.");
    setD(r.data.delivery);
  }, [apiBase, id]);

  useEffect(() => {
    let alive = true;
    apiGet<{ delivery: DeliveryDetail }>(`${apiBase}/deliveries/${id}`).then((r) => {
      if (!alive) return;
      if (r.error || !r.data) return void toast.error(r.error?.message ?? "Something went wrong.");
      setD(r.data.delivery);
    });
    return () => {
      alive = false;
    };
  }, [apiBase, id]);

  async function replay() {
    setBusy(true);
    const r = await apiPost<{ outcome: Outcome }>(`${apiBase}/deliveries/${id}/replay`, {});
    setBusy(false);
    if (r.error || !r.data) return void toast.error(r.error?.message ?? "Something went wrong.");
    if (r.data.outcome?.ok) toast.success(outcomeText(r.data.outcome));
    else toast.error(outcomeText(r.data.outcome));
    await load();
    onChanged();
  }

  let pretty = d?.body ?? "";
  try {
    pretty = JSON.stringify(JSON.parse(pretty), null, 2);
  } catch {
    // keep the raw body
  }

  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between gap-2">
        <div>
          <CardTitle className="text-base">
            <code>{d?.eventType ?? "…"}</code>
          </CardTitle>
          {d && (
            <p className="text-xs text-muted-foreground">
              Event id <code>{d.eventId}</code> to {d.endpoint.url}
            </p>
          )}
        </div>
        <div className="flex gap-2">
          {canWrite && d && d.status !== "PENDING" && (
            <Button size="sm" onClick={replay} disabled={busy || d.endpoint.status !== "ACTIVE"} title={d.endpoint.status !== "ACTIVE" ? "Resume the endpoint first" : undefined}>
              {busy ? "Sending…" : "Replay"}
            </Button>
          )}
          <Button size="sm" variant="outline" onClick={onClose}>
            Close
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {!d ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-3 text-sm">
              <StatusBadge status={d.status} />
              <span>{d.attempts} attempt{d.attempts === 1 ? "" : "s"}</span>
              {d.status === "PENDING" && <span className="text-muted-foreground">Next try {when(d.nextAttemptAt)}</span>}
              {d.replayCount > 0 && <span className="text-muted-foreground">Replayed {d.replayCount}×</span>}
            </div>
            <div>
              <h3 className="mb-1 text-sm font-medium">Body sent</h3>
              <pre className="max-h-64 overflow-auto rounded-md border bg-muted p-3 text-xs">{pretty}</pre>
            </div>
            <div>
              <h3 className="mb-1 text-sm font-medium">Attempts</h3>
              {d.log.length === 0 ? (
                <p className="text-sm text-muted-foreground">Not sent yet.</p>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>#</TableHead>
                      <TableHead>When</TableHead>
                      <TableHead>How</TableHead>
                      <TableHead>Result</TableHead>
                      <TableHead>Time</TableHead>
                      <TableHead>Response</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {d.log.map((a) => (
                      <TableRow key={a.id}>
                        <TableCell>{a.number}</TableCell>
                        <TableCell className="whitespace-nowrap">{when(a.requestedAt)}</TableCell>
                        <TableCell>{a.trigger === "auto" ? "Automatic" : a.trigger === "replay" ? "Replay" : "Test"}</TableCell>
                        <TableCell>
                          <StatusBadge tone={a.ok ? "success" : "danger"}>{a.statusCode ? `HTTP ${a.statusCode}` : a.ok ? "OK" : "No answer"}</StatusBadge>
                          {a.error && !a.ok && <div className="mt-1 text-xs text-muted-foreground">{a.error}</div>}
                        </TableCell>
                        <TableCell>{a.durationMs != null ? `${a.durationMs} ms` : "—"}</TableCell>
                        <TableCell className="max-w-xs">
                          <code className="line-clamp-3 text-xs break-all">{a.responseBody ?? "—"}</code>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}

export function WebhookManager({ apiBase, canWrite, audience }: { apiBase: string; canWrite: boolean; audience: "workspace" | "console" }) {
  const [endpoints, setEndpoints] = useState<Endpoint[] | null>(null);
  const [options, setOptions] = useState<EventOption[]>([]);
  const [deliveries, setDeliveries] = useState<DeliveryRow[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [filter, setFilter] = useState<{ endpointId: string; status: string }>({ endpointId: "", status: "" });
  const [openDelivery, setOpenDelivery] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [secret, setSecret] = useState<{ value: string; note: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirm, confirmDialog] = useConfirm();

  const loadEndpoints = useCallback(async () => {
    const r = await apiGet<{ endpoints: Endpoint[]; events: EventOption[] }>(apiBase);
    if (r.error || !r.data) return void toast.error(r.error?.message ?? "Something went wrong.");
    setEndpoints(r.data.endpoints);
    setOptions(r.data.events);
  }, [apiBase]);

  const deliveriesUrl = useCallback(
    (cursor?: string) => {
      const q = new URLSearchParams();
      if (filter.endpointId) q.set("endpointId", filter.endpointId);
      if (filter.status) q.set("status", filter.status);
      if (cursor) q.set("cursor", cursor);
      const s = q.toString();
      return `${apiBase}/deliveries${s ? `?${s}` : ""}`;
    },
    [apiBase, filter],
  );

  const loadDeliveries = useCallback(async () => {
    const r = await apiGet<{ deliveries: DeliveryRow[]; nextCursor: string | null }>(deliveriesUrl());
    if (r.error || !r.data) return void toast.error(r.error?.message ?? "Something went wrong.");
    setDeliveries(r.data.deliveries);
    setNextCursor(r.data.nextCursor);
  }, [deliveriesUrl]);

  useEffect(() => {
    let alive = true;
    apiGet<{ endpoints: Endpoint[]; events: EventOption[] }>(apiBase).then((r) => {
      if (!alive) return;
      if (r.error || !r.data) return void toast.error(r.error?.message ?? "Something went wrong.");
      setEndpoints(r.data.endpoints);
      setOptions(r.data.events);
    });
    return () => {
      alive = false;
    };
  }, [apiBase]);

  useEffect(() => {
    let alive = true;
    apiGet<{ deliveries: DeliveryRow[]; nextCursor: string | null }>(deliveriesUrl()).then((r) => {
      if (!alive) return;
      if (r.error || !r.data) return void toast.error(r.error?.message ?? "Something went wrong.");
      setDeliveries(r.data.deliveries);
      setNextCursor(r.data.nextCursor);
    });
    return () => {
      alive = false;
    };
  }, [deliveriesUrl]);

  async function more() {
    if (!nextCursor) return;
    const r = await apiGet<{ deliveries: DeliveryRow[]; nextCursor: string | null }>(deliveriesUrl(nextCursor));
    if (r.error || !r.data) return void toast.error(r.error?.message ?? "Something went wrong.");
    const page = r.data;
    setDeliveries((d) => [...d, ...page.deliveries]);
    setNextCursor(page.nextCursor);
  }

  const refresh = () => Promise.all([loadEndpoints(), loadDeliveries()]);

  async function create(v: { url: string; description: string; events: string[] }) {
    const r = await apiPost<{ endpoint: Endpoint; secret: string }>(apiBase, { url: v.url, description: v.description || undefined, events: v.events });
    if (r.error || !r.data) {
      toast.error(r.error?.message ?? "Something went wrong.");
      return false;
    }
    setAdding(false);
    setSecret({ value: r.data.secret, note: "Use it to check the OpsTrack-Signature header on every request." });
    await loadEndpoints();
    return true;
  }

  async function update(id: string, v: { url: string; description: string; events: string[] }) {
    const r = await apiPatch(`${apiBase}/${id}`, { url: v.url, description: v.description || null, events: v.events });
    if (r.error) {
      toast.error(r.error.message);
      return false;
    }
    toast.success("Endpoint saved.");
    setEditing(null);
    await loadEndpoints();
    return true;
  }

  async function setStatus(e: Endpoint, status: "ACTIVE" | "PAUSED") {
    if (status === "PAUSED" && !(await confirm({ title: "Pause this endpoint?", description: "Events that happen while it is paused are not sent to it. Deliveries already queued wait until you resume.", confirmLabel: "Pause" }))) return;
    setBusy(e.id);
    const r = await apiPatch(`${apiBase}/${e.id}`, { status });
    setBusy(null);
    if (r.error) return void toast.error(r.error.message);
    toast.success(status === "ACTIVE" ? "Endpoint resumed." : "Endpoint paused.");
    await refresh();
  }

  async function test(e: Endpoint) {
    setBusy(e.id);
    const r = await apiPost<{ deliveryId: string; outcome: Outcome }>(`${apiBase}/${e.id}/test`, {});
    setBusy(null);
    if (r.error || !r.data) return void toast.error(r.error?.message ?? "Something went wrong.");
    if (r.data.outcome?.ok) toast.success(`Test event: ${outcomeText(r.data.outcome)}`);
    else toast.error(`Test event: ${outcomeText(r.data.outcome)}`);
    await refresh();
    setOpenDelivery(r.data.deliveryId);
  }

  async function rotate(e: Endpoint) {
    if (
      !(await confirm({
        title: "Rotate the signing secret?",
        description: "A new secret is made now. For the next 24 hours requests carry signatures from both, so you can update your receiver without losing events.",
        confirmLabel: "Rotate secret",
      }))
    )
      return;
    setBusy(e.id);
    const r = await apiPost<{ secret: string; previousValidUntil: string; olderValid?: number }>(`${apiBase}/${e.id}/rotate-secret`, {});
    setBusy(null);
    if (r.error || !r.data) return void toast.error(r.error?.message ?? "Something went wrong.");
    const older = r.data.olderValid ?? 0;
    setSecret({ value: r.data.secret, note: `The old secret keeps working until ${when(r.data.previousValidUntil)}.${older ? ` ${older} earlier secret${older === 1 ? " is" : "s are"} also still valid until ${older === 1 ? "its" : "their"} own 24 hours run out.` : ""}` });
    await loadEndpoints();
  }

  async function remove(e: Endpoint) {
    if (!(await confirm({ title: "Remove this endpoint?", description: `${e.url} stops receiving events and its delivery log is deleted.`, confirmLabel: "Remove", destructive: true }))) return;
    setBusy(e.id);
    const r = await apiDelete(`${apiBase}/${e.id}`);
    setBusy(null);
    if (r.error) return void toast.error(r.error.message);
    toast.success("Endpoint removed.");
    if (filter.endpointId === e.id) setFilter((f) => ({ ...f, endpointId: "" }));
    await refresh();
  }

  return (
    <div className="space-y-6">
      {confirmDialog}
      <SecretDialog secret={secret} onClose={() => setSecret(null)} />

      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-2">
          <CardTitle>Endpoints</CardTitle>
          {canWrite && !adding && <Button onClick={() => setAdding(true)}>Add endpoint</Button>}
        </CardHeader>
        <CardContent className="space-y-4">
          {adding && (
            <div className="rounded-lg border p-4">
              <EndpointForm idPrefix="new" options={options} submitLabel="Add endpoint" onSubmit={create} onCancel={() => setAdding(false)} />
            </div>
          )}
          {endpoints === null ? (
            <p className="text-sm text-muted-foreground">Loading…</p>
          ) : endpoints.length === 0 && !adding ? (
            <EmptyState
              title="No endpoints yet"
              description={audience === "workspace" ? "Add the URL of your ERP, accounting tool or integration and pick the events it should receive." : "Add a URL to receive platform events such as workspace billing notices."}
            />
          ) : (
            <ul className="space-y-3">
              {endpoints.map((e) => (
                <li key={e.id} className="rounded-lg border p-4">
                  {editing === e.id ? (
                    <EndpointForm
                      idPrefix={`edit-${e.id}`}
                      options={options}
                      initial={{ url: e.url, description: e.description ?? "", events: e.events }}
                      submitLabel="Save"
                      onSubmit={(v) => update(e.id, v)}
                      onCancel={() => setEditing(null)}
                    />
                  ) : (
                    <div className="space-y-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <StatusBadge tone={e.status === "ACTIVE" ? "success" : e.status === "PAUSED" ? "neutral" : "danger"}>{e.status === "ACTIVE" ? "Active" : e.status === "PAUSED" ? "Paused" : "Disabled"}</StatusBadge>
                        <code className="text-sm break-all">{e.url}</code>
                      </div>
                      {e.description && <p className="text-sm">{e.description}</p>}
                      {e.disabledReason && e.status === "DISABLED" && <p className="text-sm text-destructive">Stopped sending: {e.disabledReason} Fix the receiver, then resume.</p>}
                      <p className="text-xs text-muted-foreground">
                        Events: {e.events.includes(ALL) ? "every event" : e.events.join(", ")} · Secret ending …{e.secretHint}
                        {e.previousSecretExpiresAt && new Date(e.previousSecretExpiresAt) > new Date() ? ` (old secret valid until ${when(e.previousSecretExpiresAt)})` : ""}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        Last 7 days: {e.last7Days.delivered} delivered, {e.last7Days.failed} failed, {e.last7Days.pending} waiting · Last success {when(e.lastSuccessAt)}
                        {e.consecutiveFailures > 0 ? ` · ${e.consecutiveFailures} failed attempt${e.consecutiveFailures === 1 ? "" : "s"} in a row` : ""}
                      </p>
                      {canWrite && (
                        <div className="flex flex-wrap gap-2 pt-1">
                          <Button size="sm" variant="outline" disabled={busy === e.id || e.status !== "ACTIVE"} onClick={() => test(e)}>
                            Send test event
                          </Button>
                          {e.status === "ACTIVE" ? (
                            <Button size="sm" variant="outline" disabled={busy === e.id} onClick={() => setStatus(e, "PAUSED")}>
                              Pause
                            </Button>
                          ) : (
                            <Button size="sm" variant="outline" disabled={busy === e.id} onClick={() => setStatus(e, "ACTIVE")}>
                              Resume
                            </Button>
                          )}
                          <Button size="sm" variant="outline" disabled={busy === e.id} onClick={() => setEditing(e.id)}>
                            Edit
                          </Button>
                          <Button size="sm" variant="outline" disabled={busy === e.id} onClick={() => rotate(e)}>
                            Rotate secret
                          </Button>
                          <Button size="sm" variant="destructive" disabled={busy === e.id} onClick={() => remove(e)}>
                            Remove
                          </Button>
                        </div>
                      )}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      {openDelivery && <DeliveryPanel apiBase={apiBase} id={openDelivery} canWrite={canWrite} onChanged={loadDeliveries} onClose={() => setOpenDelivery(null)} />}

      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
          <CardTitle>Delivery log</CardTitle>
          <div className="flex flex-wrap gap-2">
            <label className="sr-only" htmlFor="wh-filter-endpoint">
              Endpoint
            </label>
            <select id="wh-filter-endpoint" className={selectCls} value={filter.endpointId} onChange={(e) => setFilter((f) => ({ ...f, endpointId: e.target.value }))}>
              <option value="">All endpoints</option>
              {(endpoints ?? []).map((e) => (
                <option key={e.id} value={e.id}>
                  {e.description || e.url}
                </option>
              ))}
            </select>
            <label className="sr-only" htmlFor="wh-filter-status">
              Status
            </label>
            <select id="wh-filter-status" className={selectCls} value={filter.status} onChange={(e) => setFilter((f) => ({ ...f, status: e.target.value }))}>
              <option value="">Any status</option>
              <option value="PENDING">Waiting / retrying</option>
              <option value="DELIVERED">Delivered</option>
              <option value="FAILED">Failed</option>
            </select>
            <Button variant="outline" onClick={() => void loadDeliveries()}>
              Refresh
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          {deliveries.length === 0 ? (
            <p className="text-sm text-muted-foreground">No deliveries in the last 30 days.</p>
          ) : (
            <>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>When</TableHead>
                    <TableHead>Event</TableHead>
                    <TableHead>Endpoint</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Attempts</TableHead>
                    <TableHead>Last answer</TableHead>
                    <TableHead>
                      <span className="sr-only">Open</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {deliveries.map((d) => (
                    <TableRow key={d.id}>
                      <TableCell className="whitespace-nowrap">{when(d.createdAt)}</TableCell>
                      <TableCell>
                        <code className="text-xs">{d.eventType}</code>
                      </TableCell>
                      <TableCell className="max-w-48 truncate" title={d.url}>
                        {d.url}
                      </TableCell>
                      <TableCell>
                        <StatusBadge status={d.status}>{d.status === "PENDING" ? (d.attempts ? "Retrying" : "Waiting") : undefined}</StatusBadge>
                      </TableCell>
                      <TableCell>{d.attempts}</TableCell>
                      <TableCell className="max-w-48 truncate text-xs" title={d.lastError ?? undefined}>
                        {d.lastStatusCode ? `HTTP ${d.lastStatusCode}` : (d.lastError ?? "—")}
                      </TableCell>
                      <TableCell>
                        <Button size="sm" variant="ghost" onClick={() => setOpenDelivery(d.id)}>
                          Details
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              {nextCursor && (
                <div className="pt-3">
                  <Button variant="outline" onClick={() => void more()}>
                    Load more
                  </Button>
                </div>
              )}
            </>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Checking the signature</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2 text-sm">
          <p>
            Every request is a JSON <code>POST</code> with an <code>OpsTrack-Signature</code> header: <code>t=&lt;unix seconds&gt;,v1=&lt;signature&gt;</code>. The signature is the hex HMAC-SHA256 of{" "}
            <code>&lt;t&gt;.&lt;raw body&gt;</code> with your secret. Compare in constant time, accept any <code>v1</code> value (two are sent for 24 hours after a rotation), and refuse timestamps more than 5 minutes old.
          </p>
          <p>
            Answer with any 2xx status within 10 seconds. Anything else is retried after 1 min, 5 min, 30 min, 2 h, 6 h, 12 h and 24 h, then marked failed; you can replay it from the log. Use the event <code>id</code> (also in the{" "}
            <code>OpsTrack-Event-Id</code> header) to ignore duplicates. Redirects are not followed.
          </p>
          <pre className="overflow-auto rounded-md border bg-muted p-3 text-xs">{`const [t, ...sigs] = header.split(",");
const ts = t.slice(2);
const expected = crypto.createHmac("sha256", secret).update(\`\${ts}.\${rawBody}\`).digest("hex");
const ok = sigs.some((s) => s.slice(3).length === 64 && crypto.timingSafeEqual(Buffer.from(s.slice(3), "hex"), Buffer.from(expected, "hex")))
  && Math.abs(Date.now() / 1000 - Number(ts)) < 300;`}</pre>
        </CardContent>
      </Card>
    </div>
  );
}
