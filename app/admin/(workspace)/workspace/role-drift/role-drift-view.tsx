"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { apiPost } from "@/lib/client/api";
import { useConfirm } from "@/components/ds/confirm-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

type Perm = { key: string; label: string };
type Row = {
  userId: string; name: string; email: string; module: "STATION" | "FLEET";
  role: { id: string; name: string } | null; state: "drift" | "template_removed";
  added: Perm[]; missing: Perm[]; canReapply: boolean;
};

const MODULE_LABEL = { STATION: "Station", FLEET: "Fleet" } as const;
const userHref = (r: Row) => (r.module === "STATION" ? `/admin/station/users/${r.userId}` : `/admin/fleet/users/${r.userId}`);

function PermList({ title, items, tone }: { title: string; items: Perm[]; tone: "add" | "remove" }) {
  if (!items.length) return null;
  return (
    <div className="space-y-1">
      <p className="text-xs font-medium text-muted-foreground">{title}</p>
      <ul className="space-y-0.5 text-sm">
        {items.map((p) => (
          <li key={p.key} className="flex gap-2">
            <span aria-hidden className={tone === "add" ? "text-emerald-700 dark:text-emerald-400" : "text-destructive"}>{tone === "add" ? "+" : "−"}</span>
            <span>{p.label}</span>
            <span className="font-mono text-xs text-muted-foreground">{p.key}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function RoleDriftView({ rows, counts, modes, module }: {
  rows: Row[];
  counts: { drifted: number; inLine: number; unassigned: number };
  modes: Array<"STATION" | "FLEET">;
  module: "STATION" | "FLEET" | null;
}) {
  const router = useRouter();
  const [confirm, dialog] = useConfirm();
  const [busy, setBusy] = useState<string | null>(null);

  async function reapply(r: Row) {
    if (!r.role) return;
    const ok = await confirm({
      title: `Re-apply ${r.role.name} to ${r.name}?`,
      description: (
        <div className="space-y-3">
          <p>Their {MODULE_LABEL[r.module].toLowerCase()} permissions become exactly what the role grants today:</p>
          <PermList title="Taken away (they have it, the role doesn't)" items={r.added} tone="remove" />
          <PermList title="Given back (the role has it, they don't)" items={r.missing} tone="add" />
        </div>
      ),
      confirmLabel: "Re-apply role",
      destructive: r.added.length > 0,
    });
    if (!ok) return;
    setBusy(`${r.userId}:${r.module}`);
    const res = await apiPost(`/api/tenant/users/${r.userId}/reapply-role`, {
      module: r.module,
      expect: { added: r.added.map((p) => p.key), missing: r.missing.map((p) => p.key) },
    });
    setBusy(null);
    if (res.error) {
      toast.error(res.error.message);
      if (res.error.code === "role_drift_changed") router.refresh();
      return;
    }
    toast.success(`${r.role.name} re-applied to ${r.name}.`);
    router.refresh();
  }

  // ID-007: re-apply every row this admin may change, each against the diff shown.
  const bulk = rows.filter((r) => r.state === "drift" && r.canReapply && r.role).slice(0, 100);
  async function reapplyAll() {
    const ok = await confirm({
      title: `Re-apply roles to ${bulk.length} ${bulk.length === 1 ? "person" : "people"}?`,
      description: (
        <div className="space-y-2">
          <p>Each person&apos;s permissions become exactly what their role grants today. Extra permissions listed on this page are taken away and missing ones given back.</p>
          <p>Anyone whose permissions or role changed since this page loaded is skipped.</p>
        </div>
      ),
      confirmLabel: "Re-apply all",
      destructive: bulk.some((r) => r.added.length > 0),
    });
    if (!ok) return;
    setBusy("all");
    const res = await apiPost<{ applied: number; failed: number; results: Array<{ ok: boolean; message?: string }> }>("/api/tenant/users/role-drift/reapply", {
      items: bulk.map((r) => ({ userId: r.userId, module: r.module, expect: { added: r.added.map((p) => p.key), missing: r.missing.map((p) => p.key) } })),
    });
    setBusy(null);
    if (res.error) {
      toast.error(res.error.message);
      return;
    }
    const d = res.data;
    if (d && d.failed > 0) toast.warning(`${d.applied} re-applied, ${d.failed} skipped. ${d.results.find((x) => !x.ok)?.message ?? ""}`.trim());
    else toast.success(`Roles re-applied to ${d?.applied ?? bulk.length} ${d?.applied === 1 ? "person" : "people"}.`);
    router.refresh();
  }

  return (
    <div className="space-y-4">
      {dialog}
      {bulk.length > 1 ? (
        <div className="flex justify-end">
          <Button size="sm" variant="outline" disabled={busy !== null} onClick={reapplyAll}>
            {busy === "all" ? "Re-applying…" : `Re-apply all (${bulk.length})`}
          </Button>
        </div>
      ) : null}
      <div className="flex flex-wrap items-center gap-2 text-sm">
        {modes.length > 1 || module ? (
          <div role="tablist" aria-label="Module" className="flex gap-2">
            {[null, "STATION", "FLEET"].map((m) => (
              <Button key={m ?? "all"} asChild size="sm" variant={module === m ? "default" : "outline"} role="tab" aria-selected={module === m}>
                <Link href={m ? `/admin/workspace/role-drift?module=${m}` : "/admin/workspace/role-drift"}>{m ? MODULE_LABEL[m as "STATION" | "FLEET"] : "All"}</Link>
              </Button>
            ))}
          </div>
        ) : null}
        <span className="text-muted-foreground">
          {counts.drifted} differ · {counts.inLine} match their role
          {counts.unassigned ? ` · ${counts.unassigned} with no role recorded (set before roles were tracked: choose a role on their page)` : ""}
        </span>
      </div>

      {rows.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">Everyone matches the role they were given.</p>
      ) : (
        <ul className="flex flex-col divide-y divide-border rounded-xl border border-border">
          {rows.map((r) => (
            <li key={`${r.userId}:${r.module}`} className="flex flex-col gap-3 p-4 lg:flex-row lg:items-start lg:justify-between">
              <div className="min-w-0 space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Link href={userHref(r)} className="font-medium hover:underline">{r.name}</Link>
                  <span className="text-xs text-muted-foreground">{r.email}</span>
                  <Badge variant="outline">{MODULE_LABEL[r.module]}</Badge>
                  {r.role ? <Badge variant="outline">{r.role.name}</Badge> : <Badge variant="outline" className="text-muted-foreground">Role removed</Badge>}
                </div>
                {r.state === "template_removed" ? (
                  <p className="text-sm text-muted-foreground">The role this person was given has been deleted. Choose a new role on their page.</p>
                ) : (
                  <div className="grid gap-3 sm:grid-cols-2">
                    <PermList title="Extra (not in the role)" items={r.added} tone="add" />
                    <PermList title="Missing (in the role)" items={r.missing} tone="remove" />
                  </div>
                )}
              </div>
              {r.state === "drift" && r.canReapply ? (
                <Button size="sm" className="shrink-0" disabled={busy === `${r.userId}:${r.module}`} onClick={() => reapply(r)}>
                  {busy === `${r.userId}:${r.module}` ? "Re-applying…" : "Re-apply role"}
                </Button>
              ) : r.state === "template_removed" ? (
                <Button asChild size="sm" variant="outline" className="shrink-0"><Link href={userHref(r)}>Open user</Link></Button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
