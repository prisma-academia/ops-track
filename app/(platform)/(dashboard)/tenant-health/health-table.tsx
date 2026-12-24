"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { ArrowDown, ArrowUp, Download } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { TenantHealthRow } from "@/lib/platform/tenant-health";

type SortKey = "name" | "score" | "lastActivity" | "onTime" | "errors" | "ai" | "users" | "stations" | "planUse";
type Grade = TenantHealthRow["health"]["grade"];

const GRADE: Record<Grade, { label: string; variant: "default" | "secondary" | "destructive" }> = {
  good: { label: "Good", variant: "default" },
  watch: { label: "Watch", variant: "secondary" },
  at_risk: { label: "At risk", variant: "destructive" },
};

const VALUE: Record<SortKey, (r: TenantHealthRow) => number | string> = {
  name: (r) => r.name.toLowerCase(),
  score: (r) => r.health.score,
  lastActivity: (r) => (r.lastActivityAt ? new Date(r.lastActivityAt).getTime() : 0),
  onTime: (r) => r.onTime?.rate ?? -1,
  errors: (r) => r.errors7d.total,
  ai: (r) => Number(r.ai30d.costMicros),
  users: (r) => r.usage.users,
  stations: (r) => r.usage.stations,
  planUse: (r) => r.planUsage.peakRatio ?? -1,
};

function ago(iso: string | null) {
  if (!iso) return "Never";
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000);
  return days <= 0 ? "Today" : days === 1 ? "Yesterday" : `${days} days ago`;
}

function dollars(costMicros: string) {
  return `$${(Number(costMicros) / 1_000_000).toFixed(2)}`;
}

/** PLAT-001: sortable health table; the CSV export has every column. */
export function TenantHealthTable({ rows }: { rows: TenantHealthRow[] }) {
  // Worst first: the point of the page is to spot trouble.
  const [sort, setSort] = useState<{ key: SortKey; dir: "asc" | "desc" }>({ key: "score", dir: "asc" });
  const [q, setQ] = useState("");
  const [grade, setGrade] = useState<Grade | "all">("all");

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const filtered = rows.filter((r) => (grade === "all" || r.health.grade === grade) && (!needle || r.name.toLowerCase().includes(needle) || r.slug.includes(needle)));
    const value = VALUE[sort.key];
    return [...filtered].sort((a, b) => {
      const x = value(a);
      const y = value(b);
      const c = x < y ? -1 : x > y ? 1 : 0;
      return sort.dir === "asc" ? c : -c;
    });
  }, [rows, q, grade, sort]);

  const counts = useMemo(() => ({ good: rows.filter((r) => r.health.grade === "good").length, watch: rows.filter((r) => r.health.grade === "watch").length, at_risk: rows.filter((r) => r.health.grade === "at_risk").length }), [rows]);

  const head = (key: SortKey, label: string, align: "left" | "right" = "left") => {
    const active = sort.key === key;
    return (
      <th scope="col" className={`px-3 py-2 font-medium ${align === "right" ? "text-right" : "text-left"}`} aria-sort={active ? (sort.dir === "asc" ? "ascending" : "descending") : "none"}>
        <button
          type="button"
          className="inline-flex items-center gap-1 hover:underline"
          onClick={() => setSort((s) => (s.key === key ? { key, dir: s.dir === "asc" ? "desc" : "asc" } : { key, dir: key === "name" ? "asc" : "desc" }))}
        >
          {label}
          {active ? sort.dir === "asc" ? <ArrowUp className="size-3" aria-hidden /> : <ArrowDown className="size-3" aria-hidden /> : null}
        </button>
      </th>
    );
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <Input className="w-64" placeholder="Search workspaces" aria-label="Search workspaces" value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="flex flex-wrap gap-2" role="group" aria-label="Filter by grade">
          {(["all", "at_risk", "watch", "good"] as const).map((g) => (
            <Button key={g} size="sm" variant={grade === g ? "default" : "outline"} onClick={() => setGrade(g)} aria-pressed={grade === g}>
              {g === "all" ? `All (${rows.length})` : `${GRADE[g].label} (${counts[g]})`}
            </Button>
          ))}
        </div>
        <Button asChild size="sm" variant="outline" className="ml-auto">
          <a href="/api/platform/tenant-health/export">
            <Download className="mr-2 size-4" aria-hidden />
            Export CSV
          </a>
        </Button>
      </div>
      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full text-sm">
          <caption className="sr-only">Workspace health and usage</caption>
          <thead className="bg-muted/50">
            <tr>
              {head("name", "Workspace")}
              {head("score", "Health", "right")}
              {head("lastActivity", "Last activity")}
              {head("onTime", "Days on time", "right")}
              {head("errors", "Errors (7 d)", "right")}
              {head("ai", "AI (30 d)", "right")}
              {head("users", "Users", "right")}
              {head("stations", "Stations", "right")}
              {head("planUse", "Plan use", "right")}
            </tr>
          </thead>
          <tbody>
            {shown.length === 0 ? (
              <tr>
                <td colSpan={9} className="px-3 py-6 text-center text-muted-foreground">{rows.length ? "No workspace matches." : "No workspaces yet."}</td>
              </tr>
            ) : (
              shown.map((r) => (
                <tr key={r.id} className="border-t align-top">
                  <td className="px-3 py-2">
                    <Link href={`/tenants/${r.id}`} className="font-medium underline-offset-4 hover:underline">{r.name}</Link>
                    <div className="text-xs text-muted-foreground">
                      {r.slug} · {r.plan ?? "No plan"}
                      {r.status !== "ACTIVE" ? ` · ${r.status.toLowerCase()}` : ""}
                    </div>
                  </td>
                  <td className="px-3 py-2 text-right">
                    <div className="flex items-center justify-end gap-2">
                      <span className="tabular-nums font-medium">{r.health.score}</span>
                      <Badge variant={GRADE[r.health.grade].variant}>{GRADE[r.health.grade].label}</Badge>
                    </div>
                    {r.health.signals.length > 0 && <div className="mt-1 text-xs text-muted-foreground">{r.health.signals.slice(0, 2).join("; ")}{r.health.signals.length > 2 ? "…" : ""}</div>}
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap">{ago(r.lastActivityAt)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {r.onTime && r.onTime.rate !== null ? (
                      <>
                        {Math.round(r.onTime.rate * 100)}%
                        <div className="text-xs text-muted-foreground">{r.onTime.onTime} of {r.onTime.expected}</div>
                      </>
                    ) : (
                      <span className="text-muted-foreground">No stations</span>
                    )}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {r.errors7d.total}
                    {r.errors7d.total > 0 && (
                      <div className="text-xs text-muted-foreground">
                        {[r.errors7d.failedActions && `${r.errors7d.failedActions} actions`, r.errors7d.deadEvents && `${r.errors7d.deadEvents} jobs`, r.errors7d.failedDeliveries && `${r.errors7d.failedDeliveries} messages`].filter(Boolean).join(", ")}
                      </div>
                    )}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {dollars(r.ai30d.costMicros)}
                    <div className="text-xs text-muted-foreground">{r.ai30d.calls} calls</div>
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">{r.usage.users}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{r.usage.stations}</td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {r.planUsage.peakRatio === null ? <span className="text-muted-foreground">No limits</span> : `${Math.round(r.planUsage.peakRatio * 100)}%`}
                    {r.planUsage.atLimit.length > 0 && <div className="text-xs text-muted-foreground">At limit: {r.planUsage.atLimit.join(", ")}</div>}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted-foreground">Storage per workspace is not measured yet.</p>
    </div>
  );
}
