import Link from "next/link";
import type { TenantActor } from "@/lib/auth/permissions";
import { roleDriftReport } from "@/lib/auth/role-drift";

/**
 * ID-007: how many people in a module no longer match the role they were
 * given. 0 when the viewer can't see the report. Call it in the page itself
 * (tenant context is bound there), then render `RoleDriftNotice`.
 */
export function roleDriftCount(actor: TenantActor, module: "STATION" | "FLEET"): Promise<number> {
  return roleDriftReport(actor, { module })
    .then((r) => r.counts.drifted)
    .catch(() => 0);
}

/** ID-007: a one-line notice on the users lists, linking to the drift report. Nothing when everyone matches. */
export function RoleDriftNotice({ drifted, module, className }: { drifted: number; module: "STATION" | "FLEET"; className?: string }) {
  if (drifted === 0) return null;
  return (
    <p className={`rounded-lg border border-amber-300/60 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-500/40 dark:bg-amber-950/40 dark:text-amber-200 ${className ?? ""}`}>
      {drifted} {drifted === 1 ? "person differs" : "people differ"} from the role they were given.{" "}
      <Link href={`/admin/workspace/role-drift?module=${module}`} className="font-medium underline underline-offset-2">
        Review role drift
      </Link>
    </p>
  );
}
