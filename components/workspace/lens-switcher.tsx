"use client";

import Link from "next/link";
import { cn } from "@/lib/utils";
import type { LensId, LensNav } from "@/lib/workspace/lens";

/**
 * UX-003: the lens tabs (Command | Station | Fleet | Finance | Workspace).
 * Plain links with `aria-current`, so they work without JavaScript and screen
 * readers announce the current lens. `variant="stack"` is the phone layout
 * inside the sidebar sheet.
 */
export function LensSwitcher({
  lenses,
  activeLens,
  variant = "tabs",
  className,
}: {
  lenses: LensNav[];
  activeLens: LensId | null;
  variant?: "tabs" | "stack";
  className?: string;
}) {
  if (lenses.length < 2) return null;
  return (
    <nav aria-label="Workspace lenses" className={className}>
      <ul
        className={cn(
          variant === "tabs"
            ? "flex items-center gap-1 rounded-full border border-border bg-muted/40 p-1"
            : "grid grid-cols-2 gap-2",
        )}
      >
        {lenses.map((lens) => {
          const active = lens.id === activeLens;
          return (
            <li key={lens.id}>
              <Link
                href={lens.home}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "flex min-h-9 items-center justify-center rounded-full px-3 text-sm font-medium transition-colors",
                  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
                  variant === "stack" && "min-h-11 border border-border",
                  active
                    ? "bg-tenant-accent text-tenant-accent-foreground"
                    : "text-muted-foreground hover:bg-muted hover:text-foreground",
                )}
              >
                {lens.title}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
