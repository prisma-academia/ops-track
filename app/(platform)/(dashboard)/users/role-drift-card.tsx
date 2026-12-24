import Link from "next/link";
import type { ConsoleDriftRow } from "@/lib/auth/console-role-drift";

/**
 * ID-007 (US-2.6): console staff whose permissions differ from the role or
 * template they were given. Read-only: re-apply the role on the person's page
 * (apply-role asks for a fresh code; a named role change needs a second
 * approver). Nothing when everyone matches.
 */
export function ConsoleRoleDriftCard({ rows }: { rows: ConsoleDriftRow[] }) {
  if (rows.length === 0) return null;
  return (
    <section className="rounded-lg border border-amber-300/60 bg-amber-50 p-4 text-sm text-amber-950 dark:border-amber-500/40 dark:bg-amber-950/40 dark:text-amber-100">
      <h2 className="font-semibold">
        {rows.length} {rows.length === 1 ? "staff member differs" : "staff members differ"} from the role they were given
      </h2>
      <p className="mt-1 text-xs opacity-80">
        Permissions were changed by hand, the role template was edited, or a release changed what a named role includes. Editing a role never changes the people who
        already have it. Open a person to re-apply their role.
      </p>
      <ul className="mt-3 space-y-2">
        {rows.map((r) => (
          <li key={r.userId} className="rounded-md border border-amber-300/50 bg-background/60 p-2 dark:border-amber-500/30">
            <Link href={`/users/${r.userId}`} className="font-medium underline underline-offset-2">
              {r.name}
            </Link>{" "}
            <span className="text-xs opacity-80">
              {r.state === "template_removed"
                ? "· the role template they were given was deleted"
                : `· ${r.source === "template" ? "template" : "role"} ${r.role?.name ?? ""}`}
            </span>
            {r.state === "drift" && (
              <p className="mt-1 text-xs">
                {r.added.length > 0 && <>Extra: {r.added.map((a) => a.label).join(", ")}. </>}
                {r.missing.length > 0 && <>Missing: {r.missing.map((m) => m.label).join(", ")}.</>}
              </p>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
