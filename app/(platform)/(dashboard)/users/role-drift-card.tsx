"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { apiPost } from "@/lib/client/api";
import { useConfirm } from "@/components/ds/confirm-dialog";
import { Button } from "@/components/ui/button";
import type { ConsoleDriftRow } from "@/lib/auth/console-role-drift";

type Result = { applied: number; failed: number; results: Array<{ userId: string; ok: boolean; message?: string }> };

/**
 * ID-007 (US-2.6): console staff whose permissions differ from the role or
 * template they were given. "Re-apply all" (ID-007 follow-up) puts each person
 * back on their template or named role preset, checked against the
 * difference shown here, with a fresh code. One person at a time stays on
 * their page. Nothing when everyone matches.
 */
export function ConsoleRoleDriftCard({ rows, canWrite = false }: { rows: ConsoleDriftRow[]; canWrite?: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [failures, setFailures] = useState<Record<string, string>>({});
  const [confirm, dialog] = useConfirm();
  if (rows.length === 0) return null;
  const fixable = rows.filter((r) => r.state === "drift");

  async function reapplyAll() {
    const ok = await confirm({
      title: `Re-apply roles for ${fixable.length} ${fixable.length === 1 ? "person" : "people"}?`,
      description: "Each person gets exactly the permissions of their template or named role again: extra permissions are removed and missing ones restored. Anyone whose permissions changed since this page loaded is skipped.",
      confirmLabel: "Re-apply all",
    });
    if (!ok) return;
    setBusy(true);
    const res = await apiPost<Result>("/api/platform/users/role-drift/reapply", {
      items: fixable.map((r) => ({ userId: r.userId, expect: { added: r.added.map((a) => a.key), missing: r.missing.map((m) => m.key) } })),
    });
    setBusy(false);
    if (res.error || !res.data) {
      toast.error(res.error?.message ?? "Couldn't re-apply.");
      return;
    }
    setFailures(Object.fromEntries(res.data.results.filter((r) => !r.ok).map((r) => [r.userId, r.message ?? "Not re-applied."])));
    toast.success(res.data.failed ? `Re-applied for ${res.data.applied}; ${res.data.failed} skipped.` : `Re-applied for ${res.data.applied}.`);
    router.refresh();
  }

  return (
    <section className="rounded-lg border border-amber-300/60 bg-amber-50 p-4 text-sm text-amber-950 dark:border-amber-500/40 dark:bg-amber-950/40 dark:text-amber-100">
      {dialog}
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <h2 className="font-semibold">
            {rows.length} {rows.length === 1 ? "staff member differs" : "staff members differ"} from the role they were given
          </h2>
          <p className="mt-1 text-xs opacity-80">
            Permissions were changed by hand, the role template was edited, or a release changed what a named role includes. Editing a role never changes the people who
            already have it. Re-apply here, or open a person to choose a different role.
          </p>
        </div>
        {canWrite && fixable.length > 0 ? (
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void reapplyAll()}>
            Re-apply all
          </Button>
        ) : null}
      </div>
      <ul className="mt-3 space-y-2">
        {rows.map((r) => (
          <li key={r.userId} className="rounded-md border border-amber-300/50 bg-background/60 p-2 dark:border-amber-500/30">
            <Link href={`/users/${r.userId}`} className="font-medium underline underline-offset-2">
              {r.name}
            </Link>{" "}
            <span className="text-xs opacity-80">
              {r.state === "template_removed" ? "· the role template they were given was deleted" : `· ${r.source === "template" ? "template" : "role"} ${r.role?.name ?? ""}`}
            </span>
            {r.state === "drift" && (
              <p className="mt-1 text-xs">
                {r.added.length > 0 && <>Extra: {r.added.map((a) => a.label).join(", ")}. </>}
                {r.missing.length > 0 && <>Missing: {r.missing.map((m) => m.label).join(", ")}.</>}
              </p>
            )}
            {failures[r.userId] ? (
              <p role="alert" className="mt-1 text-xs text-destructive">
                {failures[r.userId]}
              </p>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
