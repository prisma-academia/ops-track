"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { apiGet, apiPost } from "@/lib/client/api";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { RetentionPolicyCard } from "./retention-policy-card";

/** TEN-004: workspaces waiting for deletion and what the deletion job did. */

type Waiting = {
  tenantId: string;
  name: string;
  slug: string;
  deletionDueAt: string | null;
  due: boolean;
  reason: string | null;
  lastRun: { status: string; attempts: number; error: string | null; startedAt: string } | null;
};
type Run = { id: string; tenantId: string; slug: string; status: string; attempts: number; startedAt: string; completedAt: string | null; error: string | null; retainedInvoices: number; maxAttemptsReached: boolean };
type Data = { enabled: boolean; waiting: Waiting[]; runs: Run[] };

const day = (iso: string | null) => (iso ? new Date(iso).toLocaleString() : "—");

export function DeletionsTab({ canWrite }: { canWrite: boolean }) {
  const [data, setData] = useState<Data | null>(null);
  const [retrying, setRetrying] = useState<string | null>(null);
  const [reason, setReason] = useState("");

  const load = useCallback(async () => {
    const r = await apiGet<Data>("/api/platform/tenants/deletions");
    if (r.error) return void toast.error(r.error.message);
    setData(r.data);
  }, []);

  useEffect(() => {
    let alive = true;
    apiGet<Data>("/api/platform/tenants/deletions").then((r) => {
      if (!alive) return;
      if (r.error) return void toast.error(r.error.message);
      setData(r.data);
    });
    return () => {
      alive = false;
    };
  }, []);

  async function retry(tenantId: string) {
    if (reason.trim().length < 5) return toast.error("Say what was fixed (at least 5 characters).");
    const r = await apiPost(`/api/platform/tenants/${tenantId}/deletion/retry`, { reason });
    if (r.error) return void toast.error(r.error.message);
    toast.success("The deletion job will try again on its next run.");
    setRetrying(null);
    setReason("");
    await load();
  }

  if (!data) return <p className="text-sm text-muted-foreground">Loading…</p>;
  return (
    <div className="space-y-6">
      <p className="text-sm text-muted-foreground">
        After the 30-day cooling-off the daily job deletes the workspace for good. Issued invoices are kept for the retention period set in Settings → Compliance (6 years by default; buyer anonymised unless the policy below keeps name and TIN); the audit log keeps its rows with the workspace id. Until the job starts, support can still cancel the deletion from the workspace&apos;s page.
        {data.enabled ? "" : " Hard delete is switched off (Settings → Compliance), so nothing is deleted yet."}
      </p>
      <RetentionPolicyCard canWrite={canWrite} />
      <Card>
        <CardHeader>
          <CardTitle>Waiting for deletion</CardTitle>
        </CardHeader>
        <CardContent>
          {data.waiting.length === 0 ? (
            <p className="text-sm text-muted-foreground">No workspace is waiting for deletion.</p>
          ) : (
            <ul className="space-y-3 text-sm">
              {data.waiting.map((w) => (
                <li key={w.tenantId} className="rounded-md border p-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{w.name}</span>
                    <span className="font-mono text-xs text-muted-foreground">{w.slug}</span>
                    <Badge variant={w.due ? "destructive" : "outline"}>{w.due ? "due now" : `due ${day(w.deletionDueAt)}`}</Badge>
                    {w.lastRun ? <Badge variant={w.lastRun.status === "FAILED" ? "destructive" : "outline"}>{w.lastRun.status.toLowerCase()} ×{w.lastRun.attempts}</Badge> : null}
                  </div>
                  {w.reason ? <p className="mt-1 text-muted-foreground">{w.reason}</p> : null}
                  {w.lastRun?.error ? <p className="mt-1 font-mono text-xs text-destructive">{w.lastRun.error}</p> : null}
                  {canWrite && w.lastRun?.status === "FAILED" && (
                    <div className="mt-2">
                      {retrying === w.tenantId ? (
                        <form
                          className="flex flex-wrap gap-2"
                          onSubmit={(e) => {
                            e.preventDefault();
                            void retry(w.tenantId);
                          }}
                        >
                          <Input aria-label="What was fixed" className="max-w-sm" placeholder="What was fixed? (audited)" value={reason} onChange={(e) => setReason(e.target.value)} />
                          <Button type="submit" size="sm" variant="outline">
                            Retry deletion
                          </Button>
                          <Button type="button" size="sm" variant="ghost" onClick={() => setRetrying(null)}>
                            Cancel
                          </Button>
                        </form>
                      ) : (
                        <Button size="sm" variant="outline" onClick={() => setRetrying(w.tenantId)}>
                          Retry
                        </Button>
                      )}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Deleted workspaces</CardTitle>
        </CardHeader>
        <CardContent>
          {data.runs.filter((r) => r.status === "COMPLETED").length === 0 ? (
            <p className="text-sm text-muted-foreground">None yet.</p>
          ) : (
            <table className="w-full text-sm">
              <thead className="text-left text-muted-foreground">
                <tr>
                  <th className="py-2 pr-3 font-medium">Workspace</th>
                  <th className="py-2 pr-3 font-medium">Deleted</th>
                  <th className="py-2 text-right font-medium">Invoices kept</th>
                </tr>
              </thead>
              <tbody>
                {data.runs
                  .filter((r) => r.status === "COMPLETED")
                  .map((r) => (
                    <tr key={r.id} className="border-t">
                      <td className="py-2 pr-3 font-mono text-xs">{r.slug}</td>
                      <td className="py-2 pr-3">{day(r.completedAt)}</td>
                      <td className="py-2 text-right tabular-nums">{r.retainedInvoices}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
