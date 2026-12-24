"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { apiDelete, apiGet, apiPut } from "@/lib/client/api";
import { useConfirm } from "@/components/ds/confirm-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { AiOpsOverview } from "@/lib/platform/ai-ops";

/** CON-013: console AI ops. Cost is micro-USD from the metering rows. */

const usd = (m: string | null | undefined) => {
  const v = Number(m ?? 0) / 1_000_000;
  return `$${v.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: v < 1 ? 4 : 2 })}`;
};
const int = (v: number) => v.toLocaleString();
const pct = (v: number) => `${(v * 100).toFixed(1)}%`;
const selectCls = "h-9 rounded-md border bg-background px-2 text-sm";

function Stat({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="rounded-lg border p-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="text-lg font-semibold tabular-nums">{value}</p>
    </div>
  );
}

function Breakdown({ title, rows }: { title: string; rows: Array<{ key: string; calls: number; inputTokens: number; outputTokens: number; costMicros: string }> }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
      </CardHeader>
      <CardContent>
        {rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">No calls in this window.</p>
        ) : (
          <table className="w-full text-sm">
            <thead className="text-left text-muted-foreground">
              <tr>
                <th className="py-2 pr-3 font-medium">Name</th>
                <th className="py-2 pr-3 text-right font-medium">Calls</th>
                <th className="py-2 pr-3 text-right font-medium">Tokens in / out</th>
                <th className="py-2 text-right font-medium">Cost</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.key} className="border-t">
                  <td className="py-2 pr-3 font-mono text-xs">{r.key}</td>
                  <td className="py-2 pr-3 text-right tabular-nums">{int(r.calls)}</td>
                  <td className="py-2 pr-3 text-right tabular-nums">
                    {int(r.inputTokens)} / {int(r.outputTokens)}
                  </td>
                  <td className="py-2 text-right tabular-nums">{usd(r.costMicros)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </CardContent>
    </Card>
  );
}

export function AiOpsPanel({ canPause }: { canPause: boolean }) {
  const [days, setDays] = useState(30);
  const [data, setData] = useState<AiOpsOverview | null>(null);
  const [confirm, confirmDialog] = useConfirm();
  const [budgetEdit, setBudgetEdit] = useState<{ tenantId: string; usd: string; reason: string; saving: boolean } | null>(null);

  const load = useCallback(async (d: number) => {
    const r = await apiGet<AiOpsOverview>(`/api/platform/ai-ops?days=${d}`);
    if (r.error) return void toast.error(r.error.message);
    setData(r.data);
  }, []);

  useEffect(() => {
    let alive = true;
    apiGet<AiOpsOverview>(`/api/platform/ai-ops?days=${days}`).then((r) => {
      if (!alive) return;
      if (r.error) return void toast.error(r.error.message);
      setData(r.data);
    });
    return () => {
      alive = false;
    };
  }, [days]);

  async function togglePause(t: AiOpsOverview["byTenant"][number]) {
    const pausing = !t.paused;
    const ok = await confirm({
      title: pausing ? `Pause AI for ${t.tenant.name}?` : `Resume AI for ${t.tenant.name}?`,
      description: pausing ? "No model is called for this workspace until you resume it; features fall back to their plain versions. Audited." : "The workspace's own AI settings and plan credits apply again.",
      confirmLabel: pausing ? "Pause AI" : "Resume AI",
      destructive: pausing,
    });
    if (!ok) return;
    const r = pausing ? await apiPut("/api/platform/operations/flags/ai", { tenant: t.tenant.id, enabled: false }) : await apiDelete("/api/platform/operations/flags/ai", { tenantId: t.tenant.id });
    if (r.error) return void toast.error(r.error.message);
    toast.success(pausing ? "AI paused for the workspace." : "AI resumed for the workspace.");
    await load(days);
  }

  async function saveBudget() {
    if (!budgetEdit) return;
    const usdValue = Number(budgetEdit.usd);
    if (!Number.isFinite(usdValue) || usdValue < 0) return void toast.error("Enter a budget in US dollars (0 or more).");
    if (budgetEdit.reason.trim().length < 5) return void toast.error("Give a reason (at least 5 characters).");
    setBudgetEdit({ ...budgetEdit, saving: true });
    const r = await apiPut("/api/platform/ai-ops/budget", { tenantId: budgetEdit.tenantId, monthlyBudgetUsd: usdValue, reason: budgetEdit.reason.trim() });
    if (r.error) {
      setBudgetEdit({ ...budgetEdit, saving: false });
      return void toast.error(r.error.message);
    }
    toast.success("Monthly AI budget saved.");
    setBudgetEdit(null);
    await load(days);
  }

  if (!data) return <p className="text-sm text-muted-foreground">Loading…</p>;
  const t = data.totals;
  const maxDaily = Math.max(1, ...data.daily.map((d) => Number(d.costMicros)));

  return (
    <div className="space-y-6">
      {confirmDialog}
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <select aria-label="Window" className={selectCls} value={days} onChange={(e) => setDays(Number(e.target.value))}>
          <option value={7}>Last 7 days</option>
          <option value={30}>Last 30 days</option>
          <option value={90}>Last 90 days</option>
        </select>
        <Badge variant={data.status.globallyConfigured ? "secondary" : "outline"}>AI {data.status.globallyConfigured ? "configured" : "not configured on this server"}</Badge>
        <Badge variant={data.status.consoleSwitchOn ? "secondary" : "destructive"}>Console switch {data.status.consoleSwitchOn ? "on" : "off (every workspace paused)"}</Badge>
        <Badge variant="outline">Model {data.status.model}</Badge>
      </div>

      <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <Stat label="Cost" value={usd(t.costMicros)} />
        <Stat label="Calls" value={int(t.calls)} />
        <Stat label="Failed" value={`${int(t.failed)} (${pct(t.errorRate)})`} />
        <Stat label="Tokens in / out" value={`${int(t.inputTokens)} / ${int(t.outputTokens)}`} />
        <Stat label="Avg time" value={`${(t.avgLatencyMs / 1000).toFixed(1)} s`} />
        <Stat label="Workspaces using AI" value={t.tenants} />
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Cost per day</CardTitle>
        </CardHeader>
        <CardContent>
          {data.daily.length === 0 ? (
            <p className="text-sm text-muted-foreground">No calls in this window.</p>
          ) : (
            <ul className="space-y-1 text-sm" aria-label="Cost per day">
              {data.daily.map((d) => (
                <li key={d.day} className="grid grid-cols-[6.5rem_1fr_9rem] items-center gap-3">
                  <span className="tabular-nums text-muted-foreground">{d.day}</span>
                  <span className="h-2 rounded bg-primary/70" style={{ width: `${Math.max(2, (Number(d.costMicros) / maxDaily) * 100)}%` }} aria-hidden />
                  <span className="text-right tabular-nums">
                    {usd(d.costMicros)} · {int(d.calls)}
                    {d.failed ? <span className="text-destructive"> ({d.failed} failed)</span> : null}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {data.dailyPartial ? <p className="mt-2 text-xs text-muted-foreground">Too many calls to chart them all; the chart shows the earliest 100,000. Totals above are complete.</p> : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Per workspace</CardTitle>
        </CardHeader>
        <CardContent>
          {data.byTenant.length === 0 ? (
            <p className="text-sm text-muted-foreground">No workspace used AI in this window.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-left text-muted-foreground">
                  <tr>
                    <th className="py-2 pr-3 font-medium">Workspace</th>
                    <th className="py-2 pr-3 text-right font-medium">Calls</th>
                    <th className="py-2 pr-3 text-right font-medium">Failed</th>
                    <th className="py-2 pr-3 text-right font-medium">Cost</th>
                    <th className="py-2 pr-3 text-right font-medium">Credits this month</th>
                    <th className="py-2 pr-3 font-medium">Settings</th>
                    <th className="py-2 pr-3 font-medium">Last call</th>
                    <th className="py-2" />
                  </tr>
                </thead>
                <tbody>
                  {data.byTenant.map((r) => (
                    <tr key={r.tenant.id} className="border-t align-top">
                      <td className="py-2 pr-3">
                        {r.tenant.name}
                        {r.tenant.slug ? <span className="block font-mono text-xs text-muted-foreground">{r.tenant.slug}</span> : null}
                      </td>
                      <td className="py-2 pr-3 text-right tabular-nums">{int(r.calls)}</td>
                      <td className="py-2 pr-3 text-right tabular-nums">{int(r.failed)}</td>
                      <td className="py-2 pr-3 text-right tabular-nums">{usd(r.costMicros)}</td>
                      <td className="py-2 pr-3 text-right tabular-nums">
                        {int(r.credits.used)} / {r.credits.limit === null ? "no plan" : int(r.credits.limit)}
                      </td>
                      <td className="py-2 pr-3">
                        <div className="flex flex-wrap gap-1">
                          <Badge variant={r.settings.enabled ? "secondary" : "outline"}>{r.settings.enabled ? "on" : "off"}</Badge>
                          {!r.settings.consented ? <Badge variant="outline">no data notice</Badge> : null}
                          {r.settings.monthlyBudgetMicros ? <Badge variant="outline">budget {usd(r.settings.monthlyBudgetMicros)}/mo</Badge> : null}
                          {r.paused ? <Badge variant="destructive">paused</Badge> : null}
                        </div>
                      </td>
                      <td className="py-2 pr-3 whitespace-nowrap">{r.lastCallAt ? new Date(r.lastCallAt).toLocaleString() : "—"}</td>
                      <td className="py-2 text-right">
                        {canPause && (
                          <div className="flex flex-col items-end gap-2">
                            <div className="flex gap-2">
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() =>
                                  setBudgetEdit(
                                    budgetEdit?.tenantId === r.tenant.id
                                      ? null
                                      : { tenantId: r.tenant.id, usd: r.settings.monthlyBudgetMicros ? String(Number(r.settings.monthlyBudgetMicros) / 1_000_000) : "20", reason: "", saving: false },
                                  )
                                }
                              >
                                Budget
                              </Button>
                              <Button size="sm" variant="outline" onClick={() => togglePause(r)}>
                                {r.paused ? "Resume AI" : "Pause AI"}
                              </Button>
                            </div>
                            {budgetEdit?.tenantId === r.tenant.id ? (
                              <div className="flex w-72 flex-col gap-2 rounded-md border p-2 text-left">
                                <label className="text-xs text-muted-foreground">
                                  Monthly budget (US$, up to 100)
                                  <input
                                    type="number"
                                    min={0}
                                    max={100}
                                    step="1"
                                    className="mt-1 h-8 w-full rounded-md border bg-background px-2 text-sm text-foreground"
                                    value={budgetEdit.usd}
                                    onChange={(e) => setBudgetEdit({ ...budgetEdit, usd: e.target.value })}
                                  />
                                </label>
                                <label className="text-xs text-muted-foreground">
                                  Reason (audited)
                                  <input
                                    className="mt-1 h-8 w-full rounded-md border bg-background px-2 text-sm text-foreground"
                                    value={budgetEdit.reason}
                                    maxLength={500}
                                    onChange={(e) => setBudgetEdit({ ...budgetEdit, reason: e.target.value })}
                                  />
                                </label>
                                <p className="text-xs text-muted-foreground">The owner sees and can change the same budget on their AI settings page. AI stays off until the owner turns it on.</p>
                                <div className="flex justify-end gap-2">
                                  <Button size="sm" variant="ghost" onClick={() => setBudgetEdit(null)}>
                                    Cancel
                                  </Button>
                                  <Button size="sm" disabled={budgetEdit.saving} onClick={saveBudget}>
                                    {budgetEdit.saving ? "Saving…" : "Save budget"}
                                  </Button>
                                </div>
                              </div>
                            ) : null}
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        <Breakdown title="Per feature" rows={data.byFeature.map((f) => ({ key: f.feature, ...f }))} />
        <Breakdown title="Per model" rows={data.byModel.map((m) => ({ key: m.model, ...m }))} />
      </div>
    </div>
  );
}
