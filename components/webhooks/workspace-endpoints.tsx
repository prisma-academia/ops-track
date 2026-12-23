"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { apiGet } from "@/lib/client/api";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState, StatusBadge } from "@/components/ds";

/**
 * ARCH-014 follow-up: console support view of workspace webhook endpoints.
 * Read-only: health, the last failure and 7-day counts, so support can tell a
 * customer why their events stopped. Secrets and bodies are never shown;
 * only the workspace owner can change an endpoint.
 */
type Row = {
  id: string;
  tenantId: string;
  tenantName: string | null;
  url: string;
  description: string | null;
  events: string[];
  status: "ACTIVE" | "PAUSED" | "DISABLED";
  consecutiveFailures: number;
  disabledReason: string | null;
  lastSuccessAt: string | null;
  last7Days: { pending: number; delivered: number; failed: number };
  lastFailure: { eventType: string; statusCode: number | null; error: string | null; at: string } | null;
};

const FILTERS = [
  { value: "attention", label: "Needs attention" },
  { value: "", label: "All" },
] as const;

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" }) : "never");

export function WorkspaceEndpointsSupport() {
  const [filter, setFilter] = useState<string>("attention");
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    void apiGet<{ endpoints: Row[] }>(`/api/platform/webhooks/workspaces${filter ? `?status=${filter}` : ""}`).then((res) => {
      if (!live) return;
      if (res.data) {
        setRows(res.data.endpoints);
        setError(null);
      } else setError(res.error?.message ?? "Couldn't load workspace endpoints.");
    });
    return () => {
      live = false;
    };
  }, [filter]);

  const choose = (value: string) => {
    if (value === filter) return;
    setRows(null);
    setError(null);
    setFilter(value);
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Workspace endpoints</CardTitle>
        <CardDescription>Read-only, for support. Only the workspace owner can change, resume or replay an endpoint.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex flex-wrap gap-2" role="group" aria-label="Filter endpoints">
          {FILTERS.map((f) => (
            <Button key={f.value} size="sm" variant={filter === f.value ? "default" : "outline"} aria-pressed={filter === f.value} onClick={() => choose(f.value)}>
              {f.label}
            </Button>
          ))}
        </div>
        {error ? (
          <p className="text-sm text-destructive">{error}</p>
        ) : rows === null ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : rows.length === 0 ? (
          <EmptyState title={filter === "attention" ? "Nothing needs attention" : "No workspace endpoints"} description={filter === "attention" ? "No workspace endpoint is disabled or failing." : "No workspace has registered a webhook endpoint yet."} />
        ) : (
          <ul className="space-y-3">
            {rows.map((r) => (
              <li key={r.id} className="space-y-1 rounded-lg border p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <StatusBadge tone={r.status === "ACTIVE" ? (r.consecutiveFailures ? "warning" : "success") : r.status === "PAUSED" ? "neutral" : "danger"}>
                    {r.status === "ACTIVE" ? (r.consecutiveFailures ? "Failing" : "Active") : r.status === "PAUSED" ? "Paused" : "Disabled"}
                  </StatusBadge>
                  <Link className="text-sm font-medium underline-offset-4 hover:underline" href={`/tenants/${r.tenantId}`}>
                    {r.tenantName ?? r.tenantId}
                  </Link>
                  <code className="text-xs break-all text-muted-foreground">{r.url}</code>
                </div>
                {r.description ? <p className="text-sm">{r.description}</p> : null}
                {r.status === "DISABLED" && r.disabledReason ? <p className="text-sm text-destructive">Stopped: {r.disabledReason}</p> : null}
                {r.lastFailure ? (
                  <p className="text-xs text-muted-foreground">
                    Last failure {when(r.lastFailure.at)} on {r.lastFailure.eventType}: {r.lastFailure.statusCode ? `HTTP ${r.lastFailure.statusCode}` : "no answer"}
                    {r.lastFailure.error ? ` (${r.lastFailure.error})` : ""}
                  </p>
                ) : null}
                <p className="text-xs text-muted-foreground">
                  Last 7 days: {r.last7Days.delivered} delivered, {r.last7Days.failed} failed, {r.last7Days.pending} waiting · Last success {when(r.lastSuccessAt)}
                  {r.consecutiveFailures ? ` · ${r.consecutiveFailures} failed in a row` : ""}
                </p>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
