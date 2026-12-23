"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { apiGet } from "@/lib/client/api";
import { CommandDialog, Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import type { ConsoleSearchResult } from "@/lib/platform/console-search";

type NavItem = { href: string; title: string };

/**
 * CON-003 / CON-004: ⌘K (Ctrl+K) palette for the console: jump to a page, a
 * workspace's 360 view, an invoice's workspace, or a support ticket.
 */
export function ConsolePalette({ navItems }: { navItems: NavItem[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [found, setFound] = useState<ConsoleSearchResult | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((o) => !o);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) return;
    let alive = true;
    const t = setTimeout(() => {
      void apiGet<ConsoleSearchResult>(`/api/platform/search?q=${encodeURIComponent(term)}`).then((r) => {
        if (alive) setFound(r.data ?? null);
      });
    }, 200);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [q]);

  const go = (href: string) => {
    setOpen(false);
    setQ("");
    setFound(null);
    router.push(href);
  };
  const needle = q.trim().toLowerCase();
  const pages = navItems.filter((n) => !needle || n.title.toLowerCase().includes(needle)).slice(0, 8);
  const results = needle.length >= 2 ? found : null;

  return (
    <CommandDialog open={open} onOpenChange={setOpen} title="Search the console" description="Pages, workspaces, invoice numbers and support tickets">
      <Command shouldFilter={false}>
        <CommandInput placeholder="Search pages, workspaces, invoice or ticket numbers…" value={q} onValueChange={setQ} />
        <CommandList>
          <CommandEmpty>Nothing found.</CommandEmpty>
          {pages.length > 0 && (
            <CommandGroup heading="Pages">
              {pages.map((p) => (
                <CommandItem key={p.href} value={`page:${p.href}`} onSelect={() => go(p.href)}>
                  {p.title}
                </CommandItem>
              ))}
            </CommandGroup>
          )}
          {!!results?.tenants.length && (
            <CommandGroup heading="Workspaces">
              {results.tenants.map((t) => (
                <CommandItem key={t.id} value={`tenant:${t.id}`} onSelect={() => go(`/tenants/${t.id}`)}>
                  <span className="font-medium">{t.name}</span>
                  <span className="ml-2 text-xs text-muted-foreground">{t.slug} · {t.status.toLowerCase().replace("_", " ")}</span>
                </CommandItem>
              ))}
            </CommandGroup>
          )}
          {!!results?.invoices.length && (
            <CommandGroup heading="Invoices">
              {results.invoices.map((i) => (
                <CommandItem key={i.id} value={`invoice:${i.id}`} onSelect={() => go(`/tenants/${i.tenantId}`)}>
                  <span className="font-mono text-xs">{i.number}</span>
                  <span className="ml-2 text-xs text-muted-foreground">{i.tenantName ?? "Workspace"} · {i.status.toLowerCase().replace("_", " ")}</span>
                </CommandItem>
              ))}
            </CommandGroup>
          )}
          {!!results?.tickets.length && (
            <CommandGroup heading="Support tickets">
              {results.tickets.map((t) => (
                <CommandItem key={t.id} value={`ticket:${t.id}`} onSelect={() => go(`/support?q=${encodeURIComponent(`#${t.number}`)}`)}>
                  <span className="font-mono text-xs">#{t.number}</span>
                  <span className="ml-2 truncate">{t.subject}</span>
                </CommandItem>
              ))}
            </CommandGroup>
          )}
        </CommandList>
      </Command>
    </CommandDialog>
  );
}
