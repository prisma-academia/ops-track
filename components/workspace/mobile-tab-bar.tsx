"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Bell, House, Menu, Search } from "lucide-react";
import { useSidebar } from "@/components/ui/sidebar";
import { cn } from "@/lib/utils";
import { badgeLabel, useInboxCount } from "@/lib/workspace/inbox-count";

const itemClass =
  "flex min-h-14 flex-1 flex-col items-center justify-center gap-1 text-xs font-medium focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring";

/**
 * UX-003: bottom tab bar on phones (Today · Search · Inbox · More,
 * `todov1/11` §3.2). 56 px tall targets; hidden from `md` up, where the
 * sidebar is always there. "More" opens the sidebar sheet.
 */
export function MobileTabBar({
  todayHref,
  inboxHref,
  onSearch,
}: {
  todayHref: string;
  inboxHref: string | null;
  onSearch: () => void;
}) {
  const pathname = usePathname();
  const { setOpenMobile, openMobile } = useSidebar();
  const isAt = (href: string) => pathname === href || !!pathname?.startsWith(`${href}/`);
  // UX-003: the header bell publishes the live unread count.
  const unread = useInboxCount();

  return (
    <nav
      aria-label="Quick navigation"
      className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-card/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden print:hidden"
    >
      <ul className="flex">
        <li className="flex flex-1">
          <Link
            href={todayHref}
            aria-current={isAt(todayHref) ? "page" : undefined}
            className={cn(itemClass, isAt(todayHref) ? "text-primary" : "text-muted-foreground")}
          >
            <House aria-hidden="true" className="size-5" />
            Today
          </Link>
        </li>
        <li className="flex flex-1">
          <button type="button" onClick={onSearch} className={cn(itemClass, "text-muted-foreground")}>
            <Search aria-hidden="true" className="size-5" />
            Search
          </button>
        </li>
        {inboxHref && (
          <li className="flex flex-1">
            <Link
              href={inboxHref}
              aria-current={isAt(inboxHref) ? "page" : undefined}
              className={cn(itemClass, isAt(inboxHref) ? "text-primary" : "text-muted-foreground")}
            >
              <span className="relative">
                <Bell aria-hidden="true" className="size-5" />
                {unread > 0 && (
                  <span
                    aria-hidden="true"
                    className="absolute -top-1.5 -right-2.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-destructive px-1 text-xs font-semibold leading-none text-white"
                  >
                    {badgeLabel(unread)}
                  </span>
                )}
              </span>
              Inbox
              {unread > 0 && <span className="sr-only">, {unread} unread</span>}
            </Link>
          </li>
        )}
        <li className="flex flex-1">
          <button
            type="button"
            onClick={() => setOpenMobile(true)}
            aria-expanded={openMobile}
            className={cn(itemClass, openMobile ? "text-primary" : "text-muted-foreground")}
          >
            <Menu aria-hidden="true" className="size-5" />
            More
          </button>
        </li>
      </ul>
    </nav>
  );
}
