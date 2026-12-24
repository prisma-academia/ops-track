import Link from "next/link";
import { cn } from "@/lib/utils";
import type { WorkspaceModule } from "@/lib/workspace/nav";

const LABEL: Record<WorkspaceModule, string> = { FLEET: "Fleet", STATION: "Station" };

/**
 * UX-003 follow-up: the Fleet | Station tab on a merged Workspace page
 * (Activity, Notifications). Plain links with `?module=`; the filters of one
 * half do not carry over to the other. Hidden when only one half applies.
 */
export function ModuleTabs({
  basePath,
  modules,
  active,
  label,
}: {
  basePath: string;
  modules: readonly WorkspaceModule[];
  active: WorkspaceModule;
  label: string;
}) {
  if (modules.length < 2) return null;
  return (
    <nav aria-label={label} className="mb-4">
      <ul className="inline-flex items-center gap-1 rounded-full border border-border bg-muted/40 p-1">
        {modules.map((m) => {
          const current = m === active;
          return (
            <li key={m}>
              <Link
                href={`${basePath}?module=${m}`}
                aria-current={current ? "page" : undefined}
                className={cn(
                  "flex min-h-9 items-center justify-center rounded-full px-4 text-sm font-medium transition-colors",
                  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
                  current ? "bg-tenant-accent text-tenant-accent-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground",
                )}
              >
                {LABEL[m]}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/** The half to show: the one asked for in `?module=` when allowed, else the first. */
export function pickModule(modules: readonly WorkspaceModule[], requested: string | undefined): WorkspaceModule | null {
  const asked = modules.find((m) => m === requested);
  return asked ?? modules[0] ?? null;
}
