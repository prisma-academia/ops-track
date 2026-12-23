"use client";

import { usePathname } from "next/navigation";
import { Check, ChevronDown, MapPin } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { formatScope, hrefWithScope, parseScope, type WorkspaceScope } from "@/lib/workspace/scope";

export type ScopeChipStation = { id: string; name: string; organization?: { name: string | null } | null };
export type ScopeChipOrg = { id: string; name: string };

/**
 * UX-003: the scope chip (Org ▸ Station ▸ All). Choosing a scope puts it in
 * the URL (`?scope=station:<id>`); the proxy remembers it and the server
 * checks it, so a tampered value falls back to what the person may see.
 * A full page load follows so the layout (title, logo, letterhead) and every
 * list re-read the scope.
 */
export function ScopeChip({
  stations,
  orgs,
  active,
  className,
}: {
  stations: ScopeChipStation[];
  orgs: ScopeChipOrg[];
  /** Server-validated scope (`all`, `org:<id>`, `station:<id>`). */
  active: string;
  className?: string;
}) {
  const pathname = usePathname();
  const scope = parseScope(active) ?? { kind: "all" as const };

  if (stations.length + orgs.length < 2) return null;

  const station = scope.kind === "station" || scope.kind === "id" ? stations.find((s) => s.id === scope.id) : undefined;
  const org = scope.kind === "org" || scope.kind === "id" ? orgs.find((o) => o.id === scope.id) : undefined;
  const label = station
    ? [station.organization?.name, station.name].filter(Boolean).join(" ▸ ")
    : org
      ? `${org.name} ▸ All stations`
      : "All stations";

  const choose = (next: WorkspaceScope) => {
    if (formatScope(next) === formatScope(scope)) return;
    window.location.assign(hrefWithScope(pathname ?? "/admin", window.location.search, next));
  };

  // Stations grouped under their organisation name (stations without one last).
  const groups = new Map<string, ScopeChipStation[]>();
  for (const s of stations) {
    const key = s.organization?.name ?? "";
    groups.set(key, [...(groups.get(key) ?? []), s]);
  }

  const isActive = (kind: "all" | "org" | "station", id?: string) =>
    kind === "all"
      ? scope.kind === "all"
      : (scope.kind === kind || scope.kind === "id") && "id" in scope && scope.id === id;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className={cn(
          "inline-flex h-9 max-w-64 items-center gap-2 rounded-full border border-border bg-muted/40 px-3 text-sm font-medium",
          "hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
          className,
        )}
        aria-label={`Scope: ${label}. Change scope`}
      >
        <MapPin aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        <span className="truncate">{label}</span>
        <ChevronDown aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="max-h-[70vh] w-72 overflow-y-auto">
        <DropdownMenuItem onSelect={() => choose({ kind: "all" })} className="min-h-11">
          <span className="flex-1">All stations</span>
          {isActive("all") && <Check aria-hidden="true" className="size-4" />}
        </DropdownMenuItem>
        {orgs.length > 0 && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuLabel>Organisations</DropdownMenuLabel>
            {orgs.map((o) => (
              <DropdownMenuItem key={o.id} onSelect={() => choose({ kind: "org", id: o.id })} className="min-h-11">
                <span className="flex-1 truncate">{o.name}</span>
                {isActive("org", o.id) && <Check aria-hidden="true" className="size-4" />}
              </DropdownMenuItem>
            ))}
          </>
        )}
        {Array.from(groups.entries()).map(([groupName, list]) => (
          <div key={groupName || "none"}>
            <DropdownMenuSeparator />
            <DropdownMenuLabel>{groupName ? `${groupName} stations` : "Stations"}</DropdownMenuLabel>
            {list.map((s) => (
              <DropdownMenuItem key={s.id} onSelect={() => choose({ kind: "station", id: s.id })} className="min-h-11">
                <span className="flex-1 truncate">{s.name}</span>
                {isActive("station", s.id) && <Check aria-hidden="true" className="size-4" />}
              </DropdownMenuItem>
            ))}
          </div>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
