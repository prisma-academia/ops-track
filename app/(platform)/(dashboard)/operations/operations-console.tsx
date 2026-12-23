"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { CircleAlert, CircleCheck, Clock, Loader2, PauseCircle } from "lucide-react";
import { apiDelete, apiGet, apiPost, apiPut } from "@/lib/client/api";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useConfirm } from "@/components/ds";
import { TenantWallsCard } from "./tenant-walls-card";

type Flag = {
  key: string;
  kind: "kill" | "feature" | "maintenance";
  label: string;
  description: string;
  scopes: Array<"global" | "plan" | "tenant">;
  global: { enabled: boolean; message: string | null; updatedAt: string } | null;
  effectiveGlobal: boolean;
  planOverrides: Array<{ planCode: string; planName: string; enabled: boolean; updatedAt: string }>;
  overrides: Array<{ tenantId: string; tenantName: string; enabled: boolean; message: string | null; updatedAt: string }>;
};
type Job = {
  name: string;
  schedule: string;
  enabled: boolean;
  status: "ok" | "failed" | "running" | "stuck" | "never" | "off";
  dueNow: boolean;
  nextRunAt: string | null;
  lastRun: { slot: string; startedAt: string; finishedAt: string | null; ok: boolean | null; error: string | null } | null;
  lastSuccessAt: string | null;
  failuresInRecent: number;
};
type WebhookRow = {
  id: string;
  provider: string;
  eventId: string;
  type: string;
  receivedAt: string;
  processedAt: string | null;
  attempts: number;
  lastError: string | null;
  state: "processed" | "needs_review" | "failed" | "waiting" | "gave_up";
  replayable: boolean;
};
type Overview = {
  generatedAt: string;
  outbox: {
    counts: { pending: number; due: number; retrying: number; dead: number; done: number; discarded: number };
    oldestDueAgeSeconds: number | null;
    byType: Array<{ type: string; pending: number; dead: number }>;
    failing: Array<{ id: string; type: string; tenantId: string | null; status: string; attempts: number; lastError: string | null; occurredAt: string; availableAt: string }>;
  };
  jobs: Job[];
  webhooks: { counts: { failed: number; waiting: number }; events: WebhookRow[] };
  flags: Flag[];
  maintenance: { global: string | null; tenants: Array<{ id: string; name: string; slug: string; message: string }> };
};

const when = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString("en-NG", { timeZone: "Africa/Lagos", dateStyle: "medium", timeStyle: "short" }) : "—";

function age(seconds: number | null) {
  if (seconds === null) return "—";
  if (seconds < 90) return `${seconds} s`;
  if (seconds < 5400) return `${Math.round(seconds / 60)} min`;
  return `${Math.round(seconds / 3600)} h`;
}

function Stat({ label, value, hint, alert }: { label: string; value: string | number; hint?: string; alert?: boolean }) {
  return (
    <div className="rounded-lg border p-4">
      <p className="text-sm text-muted-foreground">{label}</p>
      <p className="mt-1 flex items-center gap-1.5 text-xl font-semibold tabular-nums">
        {alert ? <CircleAlert className="size-4 text-red-600 dark:text-red-400" aria-hidden /> : null}
        {value}
      </p>
      {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

const JOB_STATUS: Record<Job["status"], { label: string; icon: React.ReactNode }> = {
  ok: { label: "Last run OK", icon: <CircleCheck className="size-4 text-emerald-600 dark:text-emerald-400" aria-hidden /> },
  failed: { label: "Last run failed", icon: <CircleAlert className="size-4 text-red-600 dark:text-red-400" aria-hidden /> },
  running: { label: "Running", icon: <Loader2 className="size-4 animate-spin" aria-hidden /> },
  stuck: { label: "Stuck (no finish)", icon: <CircleAlert className="size-4 text-amber-500" aria-hidden /> },
  never: { label: "Not run yet", icon: <Clock className="size-4 text-muted-foreground" aria-hidden /> },
  off: { label: "Off here", icon: <PauseCircle className="size-4 text-muted-foreground" aria-hidden /> },
};

const WEBHOOK_STATE: Record<WebhookRow["state"], string> = {
  processed: "Processed",
  needs_review: "Needs review",
  failed: "Failed, will retry",
  waiting: "Waiting",
  gave_up: "Gave up",
};

function flagStateText(f: Flag, enabled: boolean) {
  if (f.kind === "maintenance") return enabled ? "On: workspaces locked" : "Off";
  return enabled ? "On" : "Off";
}

function FlagCard({ flag, canWrite, onDone }: { flag: Flag; canWrite: boolean; onDone: () => void }) {
  const [message, setMessage] = useState(flag.global?.message ?? "");
  const [tenant, setTenant] = useState("");
  const [plan, setPlan] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirm, confirmDialog] = useConfirm();
  const isMaintenance = flag.kind === "maintenance";
  const globalOn = flag.effectiveGlobal;

  async function setGlobal(enabled: boolean) {
    const verb = isMaintenance ? (enabled ? "Lock every workspace" : "End maintenance") : `${enabled ? "Turn on" : "Turn off"} "${flag.label}" for every workspace`;
    if (!(await confirm({ title: `${verb}?`, description: "You may be asked for your second factor.", confirmLabel: isMaintenance ? verb : enabled ? "Turn on" : "Turn off", destructive: isMaintenance && enabled }))) return;
    setBusy(true);
    const r = await apiPut(`/api/platform/operations/flags/${flag.key}`, { tenant: null, enabled, message: message || null });
    setBusy(false);
    if (r.error) return toast.error(r.error.message);
    toast.success("Saved. Other servers pick this up within 15 seconds.");
    onDone();
  }
  async function setForTenant(enabled: boolean) {
    if (!tenant.trim()) return toast.error("Enter the workspace slug.");
    setBusy(true);
    const r = await apiPut(`/api/platform/operations/flags/${flag.key}`, { tenant: tenant.trim(), enabled });
    setBusy(false);
    if (r.error) return toast.error(r.error.message);
    toast.success("Saved for that workspace.");
    setTenant("");
    onDone();
  }
  async function setForPlan(enabled: boolean) {
    if (!plan.trim()) return toast.error("Enter the plan code.");
    if (!(await confirm({ title: `${enabled ? "Turn on" : "Turn off"} "${flag.label}" for every workspace on plan "${plan.trim()}"?`, description: "You may be asked for your second factor.", confirmLabel: enabled ? "Turn on" : "Turn off" }))) return;
    setBusy(true);
    const r = await apiPut(`/api/platform/operations/flags/${flag.key}`, { tenant: null, plan: plan.trim(), enabled });
    setBusy(false);
    if (r.error) return toast.error(r.error.message);
    toast.success("Saved for that plan. Workspaces pick it up within a minute.");
    setPlan("");
    onDone();
  }
  async function clear(tenantId: string | null, planCode: string | null = null) {
    setBusy(true);
    const r = await apiDelete(`/api/platform/operations/flags/${flag.key}`, { tenantId, plan: planCode });
    setBusy(false);
    if (r.error) return toast.error(r.error.message);
    toast.success("Back to the default.");
    onDone();
  }

  return (
    <div className="rounded-lg border p-4">
      {confirmDialog}
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="font-medium">
            {flag.label} <span className="font-mono text-xs text-muted-foreground">{flag.key}</span>
          </p>
          <p className="text-sm text-muted-foreground">{flag.description}</p>
        </div>
        <Badge variant={isMaintenance ? (globalOn ? "destructive" : "outline") : globalOn ? "secondary" : "destructive"}>
          {flag.kind === "kill" ? "Kill switch" : isMaintenance ? "Maintenance" : "Feature"}: {flagStateText(flag, globalOn)}
        </Badge>
      </div>

      {canWrite && flag.scopes.includes("global") ? (
        <div className="mt-3 flex flex-wrap items-end gap-2">
          {isMaintenance ? (
            <div className="min-w-64 flex-1 space-y-1">
              <Label htmlFor={`msg-${flag.key}`}>Message shown to users</Label>
              <Input id={`msg-${flag.key}`} value={message} maxLength={500} placeholder="OpsTrack is down for planned maintenance. Please try again shortly." onChange={(e) => setMessage(e.target.value)} />
            </div>
          ) : null}
          <Button size="sm" variant={isMaintenance === globalOn ? "outline" : "destructive"} disabled={busy} onClick={() => setGlobal(!globalOn)}>
            {isMaintenance ? (globalOn ? "End maintenance" : "Start maintenance") : globalOn ? "Turn off everywhere" : "Turn on everywhere"}
          </Button>
          {flag.global ? (
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => clear(null)}>
              Reset to default
            </Button>
          ) : null}
        </div>
      ) : null}

      {flag.scopes.includes("plan") ? (
        <div className="mt-3 space-y-2">
          <p className="text-sm font-medium">Per plan</p>
          {flag.planOverrides.length === 0 ? <p className="text-sm text-muted-foreground">No plan-specific settings.</p> : null}
          <ul className="space-y-1 text-sm">
            {flag.planOverrides.map((o) => (
              <li key={o.planCode} className="flex flex-wrap items-center gap-2">
                <span>
                  {o.planName} <span className="font-mono text-xs text-muted-foreground">{o.planCode}</span>
                </span>
                <Badge variant={o.enabled ? "secondary" : "destructive"}>{o.enabled ? "On" : "Off"}</Badge>
                <span className="text-xs text-muted-foreground">since {when(o.updatedAt)}</span>
                {canWrite ? (
                  <Button size="sm" variant="ghost" disabled={busy} onClick={() => clear(null, o.planCode)}>
                    Remove
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
          {canWrite ? (
            <div className="flex flex-wrap items-end gap-2">
              <div className="space-y-1">
                <Label htmlFor={`plan-${flag.key}`}>Plan code</Label>
                <Input id={`plan-${flag.key}`} value={plan} placeholder="e.g. growth" onChange={(e) => setPlan(e.target.value)} />
              </div>
              <Button size="sm" variant="outline" disabled={busy} onClick={() => setForPlan(false)}>
                Turn off for this plan
              </Button>
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => setForPlan(true)}>
                Turn on
              </Button>
            </div>
          ) : null}
          <p className="text-xs text-muted-foreground">
            {flag.kind === "kill" ? "Off at any level wins." : "The most specific setting wins: workspace, then plan, then everywhere."}
          </p>
        </div>
      ) : null}

      {flag.scopes.includes("tenant") ? (
        <div className="mt-3 space-y-2">
          <p className="text-sm font-medium">Per workspace</p>
          {flag.overrides.length === 0 ? <p className="text-sm text-muted-foreground">No workspace-specific settings.</p> : null}
          <ul className="space-y-1 text-sm">
            {flag.overrides.map((o) => (
              <li key={o.tenantId} className="flex flex-wrap items-center gap-2">
                <a className="underline-offset-2 hover:underline" href={`/tenants/${o.tenantId}`}>{o.tenantName}</a>
                <Badge variant={o.enabled ? "secondary" : "destructive"}>{o.enabled ? "On" : "Off"}</Badge>
                <span className="text-xs text-muted-foreground">since {when(o.updatedAt)}</span>
                {canWrite ? (
                  <Button size="sm" variant="ghost" disabled={busy} onClick={() => clear(o.tenantId)}>
                    Remove
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
          {canWrite ? (
            <div className="flex flex-wrap items-end gap-2">
              <div className="space-y-1">
                <Label htmlFor={`tenant-${flag.key}`}>Workspace slug</Label>
                <Input id={`tenant-${flag.key}`} value={tenant} placeholder="e.g. acme-fuels" onChange={(e) => setTenant(e.target.value)} />
              </div>
              <Button size="sm" variant="outline" disabled={busy} onClick={() => setForTenant(false)}>
                Turn off for this workspace
              </Button>
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => setForTenant(true)}>
                Turn on
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export function OperationsConsole({ canWrite, canReplay }: { canWrite: boolean; canReplay: boolean }) {
  const [data, setData] = useState<Overview | null>(null);
  const [filter, setFilter] = useState<"all" | "failed" | "waiting" | "processed">("failed");
  const [busy, setBusy] = useState<string | null>(null);

  const fetchOverview = useCallback(() => apiGet<Overview>(`/api/platform/operations?webhooks=${filter}`), [filter]);
  const load = useCallback(async () => {
    const r = await fetchOverview();
    if (r.error) return toast.error(r.error.message);
    setData(r.data);
  }, [fetchOverview]);

  useEffect(() => {
    let live = true;
    void fetchOverview().then((r) => {
      if (!live) return;
      if (r.error) toast.error(r.error.message);
      else setData(r.data);
    });
    return () => {
      live = false;
    };
  }, [fetchOverview]);

  async function act(id: string, url: string, body: unknown, done: string) {
    setBusy(id);
    const r = await apiPost<{ ok?: boolean; error?: string | null }>(url, body);
    setBusy(null);
    if (r.error) {
      toast.error(r.error.message);
    } else if (r.data && r.data.ok === false) {
      toast.error(`Ran, but failed: ${r.data.error ?? "see the job's last error"}`);
    } else {
      toast.success(done);
    }
    await load();
  }

  function retryAll(type: string | null) {
    const what = type ? `every failed "${type}" item` : "every failed item";
    if (!window.confirm(`Retry ${what} now? You may be asked for your second factor.`)) return;
    void act(type ? `all:${type}` : "all", "/api/platform/operations/outbox/retry-failed", { type }, "Queued to retry now.");
  }

  function discard(id: string) {
    const reason = prompt("Why should this never be delivered? (recorded in the audit log)");
    if (reason === null) return;
    void act(id, `/api/platform/operations/outbox/${id}/discard`, { reason }, "Discarded.");
  }

  if (!data) return <p className="text-sm text-muted-foreground">Loading…</p>;
  const { outbox, jobs, webhooks, flags, maintenance } = data;

  return (
    <div className="space-y-6">
      {maintenance.global ? (
        <div role="status" className="flex items-start gap-2 rounded-lg border border-red-300 bg-red-50 p-4 text-sm dark:border-red-900 dark:bg-red-950">
          <CircleAlert className="mt-0.5 size-4 text-red-600 dark:text-red-400" aria-hidden />
          <p>
            <span className="font-medium">Maintenance mode is on for every workspace.</span> Users see: “{maintenance.global}”
          </p>
        </div>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>Background queue</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
            <Stat label="Waiting" value={outbox.counts.pending} hint={`${outbox.counts.due} due now`} />
            <Stat label="Oldest due" value={age(outbox.oldestDueAgeSeconds)} hint="Should stay under a few minutes" alert={(outbox.oldestDueAgeSeconds ?? 0) > 900} />
            <Stat label="Retrying" value={outbox.counts.retrying} hint="Failed at least once" />
            <Stat label="Failed (gave up)" value={outbox.counts.dead} alert={outbox.counts.dead > 0} hint="After 8 tries" />
            <Stat label="Delivered" value={outbox.counts.done} />
            <Stat label="Discarded" value={outbox.counts.discarded} />
          </div>
          {outbox.failing.length === 0 ? (
            <p className="flex items-center gap-2 text-sm">
              <CircleCheck className="size-4 text-emerald-600 dark:text-emerald-400" aria-hidden /> Nothing is failing.
            </p>
          ) : (
            <div className="overflow-x-auto">
              {canWrite ? (
                <div className="mb-2 flex flex-wrap items-center gap-2">
                  <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => retryAll(null)}>
                    Retry all failed
                  </Button>
                  {outbox.byType
                    .filter((t) => t.dead > 0)
                    .slice(0, 5)
                    .map((t) => (
                      <Button key={t.type} size="sm" variant="ghost" disabled={busy !== null} onClick={() => retryAll(t.type)}>
                        Retry {t.type} ({t.dead})
                      </Button>
                    ))}
                </div>
              ) : null}
              <table className="w-full text-sm">
                <thead className="text-left text-muted-foreground">
                  <tr>
                    <th className="py-2 pr-3 font-medium">Item</th>
                    <th className="py-2 pr-3 font-medium">State</th>
                    <th className="py-2 pr-3 font-medium">Tries</th>
                    <th className="py-2 pr-3 font-medium">Created</th>
                    <th className="py-2 pr-3 font-medium">Last error</th>
                    <th className="py-2 font-medium" />
                  </tr>
                </thead>
                <tbody>
                  {outbox.failing.map((e) => (
                    <tr key={e.id} className="border-t align-top">
                      <td className="py-2 pr-3 font-mono text-xs">{e.type}</td>
                      <td className="py-2 pr-3">{e.status === "DEAD" ? "Gave up" : `Next try ${when(e.availableAt)}`}</td>
                      <td className="py-2 pr-3 tabular-nums">{e.attempts}</td>
                      <td className="whitespace-nowrap py-2 pr-3">{when(e.occurredAt)}</td>
                      <td className="max-w-md py-2 pr-3 text-xs text-muted-foreground">{e.lastError ?? "—"}</td>
                      <td className="whitespace-nowrap py-2 text-right">
                        {canWrite ? (
                          <>
                            <Button size="sm" variant="outline" disabled={busy === e.id} onClick={() => act(e.id, `/api/platform/operations/outbox/${e.id}/retry`, {}, "Queued to retry now.")}>
                              Retry now
                            </Button>{" "}
                            <Button size="sm" variant="ghost" disabled={busy === e.id} onClick={() => discard(e.id)}>
                              Discard
                            </Button>
                          </>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {outbox.byType.length > 0 ? (
            <p className="text-xs text-muted-foreground">
              By type: {outbox.byType.map((t) => `${t.type} (${t.pending} waiting${t.dead ? `, ${t.dead} failed` : ""})`).join(" · ")}
            </p>
          ) : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Scheduled jobs</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="mb-3 text-sm text-muted-foreground">Run by the worker in Lagos time. Each job is safe to run again; &quot;Run now&quot; runs it once even if clicked twice.</p>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-muted-foreground">
                <tr>
                  <th className="py-2 pr-3 font-medium">Job</th>
                  <th className="py-2 pr-3 font-medium">Schedule</th>
                  <th className="py-2 pr-3 font-medium">Status</th>
                  <th className="py-2 pr-3 font-medium">Last run</th>
                  <th className="py-2 pr-3 font-medium">Next run</th>
                  <th className="py-2 font-medium" />
                </tr>
              </thead>
              <tbody>
                {jobs.map((j) => (
                  <tr key={j.name} className="border-t align-top">
                    <td className="py-2 pr-3 font-mono text-xs">{j.name}</td>
                    <td className="py-2 pr-3">{j.schedule}</td>
                    <td className="py-2 pr-3">
                      <span className="inline-flex items-center gap-1">
                        {JOB_STATUS[j.status].icon}
                        {JOB_STATUS[j.status].label}
                      </span>
                      {j.lastRun?.error ? <span className="block max-w-xs text-xs text-muted-foreground">{j.lastRun.error}</span> : null}
                    </td>
                    <td className="whitespace-nowrap py-2 pr-3">
                      {when(j.lastRun?.startedAt ?? null)}
                      {j.lastSuccessAt && j.status === "failed" ? <span className="block text-xs text-muted-foreground">Last OK {when(j.lastSuccessAt)}</span> : null}
                    </td>
                    <td className="whitespace-nowrap py-2 pr-3">{j.dueNow ? "Due now" : when(j.nextRunAt)}</td>
                    <td className="py-2 text-right">
                      {canWrite && j.enabled ? (
                        <Button size="sm" variant="outline" disabled={busy === j.name} onClick={() => act(j.name, `/api/platform/operations/jobs/${j.name}/run`, {}, "Job finished.")}>
                          {busy === j.name ? "Running…" : "Run now"}
                        </Button>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Payment webhooks received</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="text-muted-foreground">
              {webhooks.counts.failed} failed · {webhooks.counts.waiting} waiting. Failed events retry by themselves for about 4 hours.
            </span>
            <div className="ml-auto flex gap-1">
              {(["failed", "waiting", "processed", "all"] as const).map((f) => (
                <Button key={f} size="sm" variant={filter === f ? "secondary" : "ghost"} onClick={() => setFilter(f)}>
                  {f === "all" ? "All" : f[0].toUpperCase() + f.slice(1)}
                </Button>
              ))}
            </div>
          </div>
          {webhooks.events.length === 0 ? (
            <p className="text-sm text-muted-foreground">No events in this view.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-left text-muted-foreground">
                  <tr>
                    <th className="py-2 pr-3 font-medium">Event</th>
                    <th className="py-2 pr-3 font-medium">Received</th>
                    <th className="py-2 pr-3 font-medium">State</th>
                    <th className="py-2 pr-3 font-medium">Tries</th>
                    <th className="py-2 pr-3 font-medium">Note</th>
                    <th className="py-2 font-medium" />
                  </tr>
                </thead>
                <tbody>
                  {webhooks.events.map((e) => (
                    <tr key={e.id} className="border-t align-top">
                      <td className="py-2 pr-3">
                        <span className="font-mono text-xs">{e.provider} · {e.type}</span>
                        <span className="block font-mono text-xs text-muted-foreground">{e.eventId}</span>
                      </td>
                      <td className="whitespace-nowrap py-2 pr-3">{when(e.receivedAt)}</td>
                      <td className="py-2 pr-3">{WEBHOOK_STATE[e.state]}</td>
                      <td className="py-2 pr-3 tabular-nums">{e.attempts}</td>
                      <td className="max-w-sm py-2 pr-3 text-xs text-muted-foreground">{e.lastError ?? "—"}</td>
                      <td className="py-2 text-right">
                        {canReplay && e.replayable ? (
                          <Button size="sm" variant="outline" disabled={busy === e.id} onClick={() => act(e.id, `/api/platform/operations/webhooks/${e.id}/replay`, {}, "Replayed.")}>
                            Replay
                          </Button>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Switches and maintenance</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {flags.map((f) => (
            <FlagCard key={`${f.key}:${f.global?.updatedAt ?? "default"}`} flag={f} canWrite={canWrite} onDone={load} />
          ))}
          <div className="rounded-lg border p-4">
            <p className="font-medium">Workspaces in their own maintenance mode</p>
            {maintenance.tenants.length === 0 ? (
              <p className="text-sm text-muted-foreground">None. Turn it on for one workspace from its page under Tenants.</p>
            ) : (
              <ul className="mt-1 space-y-1 text-sm">
                {maintenance.tenants.map((t) => (
                  <li key={t.id}>
                    <a className="underline-offset-2 hover:underline" href={`/tenants/${t.id}`}>{t.name}</a>{" "}
                    <span className="text-xs text-muted-foreground">“{t.message}”</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </CardContent>
      </Card>

      <TenantWallsCard />
    </div>
  );
}
