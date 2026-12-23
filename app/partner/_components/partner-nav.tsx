"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

export type PartnerSection = { href: string; label: string };

/** FLT-012: URL-routed sections of the transporter portal. */
export function PartnerNav({ sections }: { sections: PartnerSection[] }) {
  const here = usePathname() ?? "";
  return (
    <nav aria-label="Transporter portal" className="-mx-1 flex gap-1 overflow-x-auto border-b border-border pb-px">
      {sections.map((s) => {
        const active = s.href === "/partner" ? here === "/partner" : here === s.href || here.startsWith(`${s.href}/`);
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
