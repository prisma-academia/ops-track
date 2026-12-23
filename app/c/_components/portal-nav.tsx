"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

export type PortalSection = { href: string; label: string };

/** COM-004 (`11` §4.5): URL-routed sections of the client portal. */
export function PortalNav({ sections }: { sections: PortalSection[] }) {
  const path = usePathname() ?? "";
  // The portal is served from /c/* behind the tenant host; match either form.
  const here = path.replace(/^\/c(?=\/)/, "");
  return (
    <nav aria-label="Client portal" className="-mx-1 flex gap-1 overflow-x-auto border-b border-border pb-px">
      {sections.map((s) => {
        const active = here === s.href || here.startsWith(`${s.href}/`);
        return (
          <Link
            key={s.href}
            href={s.href}
            aria-current={active ? "page" : undefined}
            className={`whitespace-nowrap rounded-t-md border-b-2 px-3 py-2 text-sm font-medium transition-colors ${active ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"}`}
          >
            {s.label}
          </Link>
        );
      })}
    </nav>
  );
}
