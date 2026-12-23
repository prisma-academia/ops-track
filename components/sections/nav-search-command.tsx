"use client";

import { useEffect, useMemo, useState } from "react";
import { FileText, Fuel, Receipt, Truck, User, Users, TriangleAlert, Package, Route, Car, Zap, type LucideIcon } from "lucide-react";
import { apiGet } from "@/lib/client/api";
import type { SearchAction, SearchHit, SearchKind } from "@/lib/search/entities";
import { usePathname, useRouter } from "next/navigation";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import {
  Dialog,
  DialogContent,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  flattenNavForSearch,
  resolveNavIcon,
  type NavItem,
  type SearchNavEntry,
} from "@/components/sections/main-nav";

function isStationAdminPath(pathname: string | null): boolean {
  if (!pathname) return false;
  return pathname === "/admin/station" || pathname.startsWith("/admin/station/");
}

function navModuleLabel(pathname: string | null): "Fleet" | "Station" | "Platform" | "Pages" {
  if (!pathname) return "Pages";
  if (isStationAdminPath(pathname)) return "Station";
  if (pathname.startsWith("/admin") && !pathname.startsWith("/admin/auth")) return "Fleet";
  if (
    pathname.startsWith("/dashboard") ||
    pathname.startsWith("/tenants") ||
    pathname.startsWith("/users") ||
    pathname.startsWith("/role-templates") ||
    pathname.startsWith("/activity") ||
    pathname.startsWith("/settings")
  ) {
    return "Platform";
  }
  return "Pages";
}

function groupEntries(entries: SearchNavEntry[], moduleLabel: string) {
  const grouped = new Map<string, SearchNavEntry[]>();
  for (const entry of entries) {
    const heading = entry.group === "Pages" ? moduleLabel : entry.group;
    const list = grouped.get(heading) ?? [];
    list.push(entry);
    grouped.set(heading, list);
  }
  return Array.from(grouped.entries());
}

interface NavSearchCommandProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  navItems: NavItem[];
  /** UX-005: also search records (plates, waybills, orders, invoices…) and offer quick actions (tenant workspace). */
  entitySearch?: boolean;
}

const KIND: Record<SearchKind, { label: string; icon: LucideIcon }> = {
  station: { label: "Stations", icon: Fuel },
  waybill: { label: "Waybills", icon: Receipt },
  client: { label: "Clients", icon: Users },
  vehicle: { label: "Client vehicles", icon: Car },
  invoice: { label: "Invoices", icon: FileText },
  exception: { label: "Exceptions", icon: TriangleAlert },
  truck: { label: "Trucks", icon: Truck },
  driver: { label: "Drivers", icon: User },
  order: { label: "Orders", icon: Package },
  trip: { label: "Trips", icon: Route },
  customer: { label: "B2B clients", icon: Users },
};

type SearchResult = { q: string; hits: SearchHit[]; actions: SearchAction[] };

/** Debounced record search; keeps the last answer while the next one loads. */
function useEntitySearch(enabled: boolean, open: boolean, q: string) {
  const [result, setResult] = useState<SearchResult | null>(null);
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    if (!enabled || !open) return;
    const ctrl = new AbortController();
    const term = q.trim();
    const t = setTimeout(async () => {
      setLoading(true);
      const res = await apiGet<SearchResult>(`/api/tenant/search?q=${encodeURIComponent(term.length >= 2 ? term : "")}`, { signal: ctrl.signal, retries: 0 });
      if (!ctrl.signal.aborted) {
        if (res.data) setResult(res.data);
        setLoading(false);
      }
    }, term.length >= 2 ? 200 : 0);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
  }, [enabled, open, q]);
  return { result, loading };
}

export function NavSearchCommand({ open, onOpenChange, navItems, entitySearch = false }: NavSearchCommandProps) {
  const router = useRouter();
  const pathname = usePathname();
  const moduleLabel = navModuleLabel(pathname);

  const groups = useMemo(() => {
    const entries = flattenNavForSearch(navItems, moduleLabel);
    return groupEntries(entries, moduleLabel);
  }, [navItems, moduleLabel]);
  const [q, setQ] = useState("");
  const { result, loading } = useEntitySearch(entitySearch, open, q);
  // Records found for what is typed now (cmdk still ranks them; the query is in their value so they are not filtered out).
  const term = q.trim();
  const hitGroups = useMemo(() => {
    const hits = result && term.length >= 2 && result.q === term ? result.hits : [];
    const m = new Map<SearchKind, SearchHit[]>();
    for (const h of hits) m.set(h.kind, [...(m.get(h.kind) ?? []), h]);
    return [...m.entries()];
  }, [result, term]);
  const go = (href: string) => {
    onOpenChange(false);
    setQ("");
    router.push(href);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="p-0 border-none sm:max-w-xl gap-0 overflow-hidden shadow-lg"
        showCloseButton={false}
      >
        <DialogTitle className="sr-only">{entitySearch ? "Search records, pages and actions" : `Search ${moduleLabel} pages`}</DialogTitle>
        <Command className="rounded-none">
          <CommandInput
            placeholder={entitySearch ? "Search plates, waybills, orders, clients, pages…" : `Search ${moduleLabel.toLowerCase()} pages...`}
            value={q}
            onValueChange={setQ}
            autoFocus
          />
          <CommandList className="max-h-[min(420px,70vh)]">
            <CommandEmpty>{loading ? "Searching…" : entitySearch && term.length < 2 ? "Type at least 2 characters to search records." : "Nothing found."}</CommandEmpty>
            {hitGroups.map(([kind, list]) => {
              const Icon = KIND[kind].icon;
              return (
                <CommandGroup key={`hits-${kind}`} heading={KIND[kind].label}>
                  {list.map((h) => (
                    <CommandItem key={`${kind}:${h.id}`} value={`${kind}:${h.id} ${h.title} ${h.subtitle ?? ""} ${term}`} onSelect={() => go(h.href)}>
                      <Icon className="size-4 text-muted-foreground" aria-hidden="true" />
                      <span className="flex min-w-0 flex-col">
                        <span className="truncate">{h.title}</span>
                        {h.subtitle ? <span className="truncate text-xs text-muted-foreground">{h.subtitle}</span> : null}
                      </span>
                    </CommandItem>
                  ))}
                </CommandGroup>
              );
            })}
            {result?.actions.length ? (
              <CommandGroup heading="Actions">
                {result.actions.map((a) => (
                  <CommandItem key={a.id} value={`action:${a.id} ${a.title}`} keywords={a.keywords.split(" ")} onSelect={() => go(a.href)}>
                    <Zap className="size-4 text-muted-foreground" aria-hidden="true" />
                    <span>{a.title}</span>
                  </CommandItem>
                ))}
              </CommandGroup>
            ) : null}
            {groups.map(([heading, items]) => (
              <CommandGroup key={heading} heading={heading}>
                {items.map((item) => {
                  const Icon = resolveNavIcon(item.icon);
                  return (
                    <CommandItem
                      key={item.href}
                      value={`${item.title} ${heading} ${item.href}`}
                      onSelect={() => go(item.href)}
                    >
                      {Icon ? <Icon className="size-4 text-muted-foreground" /> : null}
                      <span>{item.title}</span>
                    </CommandItem>
                  );
                })}
              </CommandGroup>
            ))}
          </CommandList>
        </Command>
      </DialogContent>
    </Dialog>
  );
}
