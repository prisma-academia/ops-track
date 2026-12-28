'use client'

import ProfileDropdown from "@/components/sections/dropdown-profile"
import { Button } from "@/components/ui/button"
import { SidebarTrigger } from "@/components/ui/sidebar"
import { apiGet, apiPost } from "@/lib/client/api"
import { Bell, Check, Info, MessageSquare, Moon, Search, Sun } from "lucide-react"
import Link from "next/link"
import { usePathname } from "next/navigation"
import {
  Breadcrumb,
  BreadcrumbEllipsis,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb"
import { Fragment } from "react"
import { useTheme } from "next-themes"
import { useEffect, useState } from "react"

import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet"

type InboxItem = {
  id: string
  readAt: string | null
  createdAt: string
  message: {
    title: string
    body: string
    module: "STATION" | "FLEET"
  }
}

function timeAgo(value: string) {
  const delta = Date.now() - new Date(value).getTime()
  const minutes = Math.max(0, Math.floor(delta / 60000))
  if (minutes < 1) return "Just now"
  if (minutes < 60) return `${minutes}m ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h ago`
  const days = Math.floor(hours / 24)
  return days === 1 ? "Yesterday" : `${days}d ago`
}

type Crumb = { label: string; href: string }

const ID_SEGMENT = /^([0-9a-f]{8}-[0-9a-f]{4}-|c[a-z0-9]{20,}|\d+$)/i

function titleCase(segment: string) {
  return decodeURIComponent(segment)
    .replace(/[-_]+/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase())
}

/** Breadcrumb trail derived from the URL: Home / Section / ... / Page. */
function buildCrumbs(pathname: string): Crumb[] {
  const segments = pathname.split("/").filter(Boolean)
  if (segments[0] === "admin") segments.shift()
  const isStation = segments[0] === "station"
  const baseHref = isStation ? "/admin/station" : "/admin"
  const rest = isStation ? segments.slice(1) : segments
  const crumbs: Crumb[] = [{ label: "Home", href: baseHref }]
  let href = baseHref
  rest.forEach((segment) => {
    href += `/${segment}`
    crumbs.push({ label: ID_SEGMENT.test(segment) ? "Details" : titleCase(segment), href })
  })
  return crumbs
}

function HeaderBreadcrumb() {
  const pathname = usePathname()
  const crumbs = buildCrumbs(pathname || "/")
  // Collapse the middle once the trail gets long: Home / … / Parent / Page
  const collapsed = crumbs.length > 4
  const visible = collapsed ? [crumbs[0], null, ...crumbs.slice(-2)] : crumbs
  return (
    <Breadcrumb className="hidden min-w-0 md:block">
      <BreadcrumbList className="flex-nowrap">
        {visible.map((crumb, index) => {
          const isLast = index === visible.length - 1
          return (
            <Fragment key={crumb ? crumb.href : "ellipsis"}>
              <BreadcrumbItem className="min-w-0">
                {crumb === null ? (
                  <BreadcrumbEllipsis />
                ) : isLast ? (
                  <BreadcrumbPage className="truncate">{crumb.label}</BreadcrumbPage>
                ) : (
                  <BreadcrumbLink asChild>
                    <Link href={crumb.href} className="truncate">
                      {crumb.label}
                    </Link>
                  </BreadcrumbLink>
                )}
              </BreadcrumbItem>
              {!isLast && <BreadcrumbSeparator />}
            </Fragment>
          )
        })}
      </BreadcrumbList>
    </Breadcrumb>
  )
}

/** Non-reversible seed so no name or email is sent to the avatar service. */
function avatarSeed(value: string) {
  let h = 5381
  for (let i = 0; i < value.length; i++) h = ((h << 5) + h + value.charCodeAt(i)) | 0
  return `u${(h >>> 0).toString(16)}`
}

function initialsOf(name?: string | null, email?: string | null) {
  const source = (name?.trim() || email?.split("@")[0] || "?").replace(/[._-]+/g, " ")
  const parts = source.split(/\s+/).filter(Boolean)
  const letters = parts.length > 1 ? parts[0][0] + parts[parts.length - 1][0] : parts[0].slice(0, 2)
  return letters.toUpperCase()
}

/** DiceBear "glass" background with bold initials on top. */
function HeaderAvatar({ name, email }: { name?: string | null; email?: string | null }) {
  const seed = avatarSeed((name || email || "user").toLowerCase())
  return (
    <div className="relative size-[46px] shrink-0 overflow-hidden rounded-full bg-muted ring-1 ring-black/5">
      <img
        src={`https://api.dicebear.com/9.x/glass/svg?seed=${seed}`}
        alt=""
        className="absolute inset-0 size-full object-cover"
      />
      <span className="absolute inset-0 flex items-center justify-center text-sm font-extrabold tracking-tight text-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.45)]">
        {initialsOf(name, email)}
      </span>
    </div>
  )
}

const headerCircleButtonClass =
  "size-[46px] shrink-0 rounded-full border-0 bg-card shadow-xs hover:bg-card/80 dark:bg-background/60 dark:hover:bg-background"

interface HeaderV2Props {
  user?: {
    name?: string | null;
    email?: string | null;
    image?: string | null;
  };
  onSearchClick?: () => void;
  onLogout?: () => void;
  stations?: { id: string; name: string; code: string }[];
  activeStationId?: string;
  profileHref?: string;
}

export default function HeaderV2({
  user,
  onLogout,
  onSearchClick,
  stations = [],
  activeStationId = "all",
  profileHref
}: HeaderV2Props) {
  const { theme, resolvedTheme, setTheme } = useTheme()
  const [items, setItems] = useState<InboxItem[]>([])
  const [unreadCount, setUnreadCount] = useState(0)
  const [modKey, setModKey] = useState("Ctrl")

  const isDark = theme === "dark" || resolvedTheme === "dark"

  useEffect(() => {
    if (/Mac|iPhone|iPod|iPad/.test(navigator.platform)) {
      setModKey("⌘")
    }
  }, [])

  async function loadInbox() {
    const res = await apiGet<{ items: InboxItem[]; unreadCount: number }>("/api/tenant/notifications/inbox")
    if (res.data) {
      setItems(res.data.items ?? [])
      setUnreadCount(res.data.unreadCount ?? 0)
    }
  }

  useEffect(() => {
    loadInbox()
  }, [])

  async function markAllRead() {
    await apiPost("/api/tenant/notifications/inbox/read", { all: true })
    setItems((prev) => prev.map((item) => ({ ...item, readAt: item.readAt ?? new Date().toISOString() })))
    setUnreadCount(0)
  }

  return (
    <header className="sticky top-0 z-50 w-full px-4 pt-3 sm:px-8 sm:pt-4">
      <div className="relative flex h-[70px] items-center justify-between gap-3.5 rounded-[26px] bg-muted/80 px-3.5 backdrop-blur dark:bg-card/90 sm:px-4.5">
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <SidebarTrigger className="size-10 shrink-0 cursor-pointer rounded-full bg-card text-foreground shadow-xs hover:bg-card/80 dark:bg-background/60 dark:hover:bg-background" />
          {onSearchClick && (
            <button
              type="button"
              onClick={onSearchClick}
              aria-label="Search pages"
              className="hidden h-[46px] w-full max-w-[380px] items-center gap-3 rounded-full bg-card px-4 text-sm text-muted-foreground shadow-xs transition-colors hover:text-foreground dark:bg-background/60 md:flex"
            >
              <Search className="size-[18px] shrink-0 text-muted-foreground" />
              <span className="flex-1 truncate text-left">Search pages...</span>
              <kbd className="pointer-events-none hidden select-none items-center rounded-[7px] bg-muted px-2 py-0.5 font-mono text-[11px] font-medium text-muted-foreground sm:inline-flex">
                {modKey}K
              </kbd>
            </button>
          )}
          <div className="hidden min-w-0 xl:block">
            <HeaderBreadcrumb />
          </div>
        </div>

        <div className="ml-auto flex items-center gap-3">
          {onSearchClick && (
            <Button
              type="button"
              variant="outline"
              size="icon-lg"
              onClick={onSearchClick}
              aria-label="Search pages"
              className={`${headerCircleButtonClass} text-foreground md:hidden`}
            >
              <Search className="h-5 w-5" />
            </Button>
          )}
          {/* Messages (placeholder, no action yet) */}
          <Button
            type="button"
            variant="outline"
            size="icon-lg"
            className={`${headerCircleButtonClass} relative text-foreground`}
          >
            <MessageSquare className="h-5 w-5" />
            <span className="sr-only">Messages</span>
          </Button>

          {/* Notifications Sheet */}
          <Sheet>
            <SheetTrigger asChild>
              <Button
                variant="outline"
                size="icon-lg"
                className={`${headerCircleButtonClass} relative text-foreground`}
              >
                <Bell className="h-5 w-5" />
                {unreadCount > 0 && (
                  <span className="absolute top-2.5 right-2.5 flex h-2 w-2 rounded-full bg-rose-500 ring-2 ring-card">
                    <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-rose-400 opacity-75"></span>
                  </span>
                )}
                <span className="sr-only">Notifications</span>
              </Button>
            </SheetTrigger>
            <SheetContent className="w-full sm:max-w-md p-0 flex flex-col h-full bg-background border-l border-border/40 shadow-xl" showCloseButton={true}>
              <SheetHeader className="p-6 border-b border-border/40">
                <div className="flex items-center justify-between">
                  <SheetTitle className="text-lg font-bold flex items-center gap-2 text-foreground">
                    Notifications
                  </SheetTitle>
                  <span className="text-xs bg-primary/10 text-primary font-semibold px-2.5 py-0.5 rounded-full">
                    {unreadCount} New
                  </span>
                </div>
                <SheetDescription className="text-xs mt-1 text-muted-foreground">
                  Stay updated with station operations and logistics.
                </SheetDescription>
              </SheetHeader>
              <div className="flex-1 overflow-y-auto divide-y divide-border/30">
                {items.length === 0 ? (
                  <p className="p-6 text-sm text-muted-foreground">No notifications yet.</p>
                ) : items.map((n) => {
                  const unread = !n.readAt;
                  return (
                    <div
                      key={n.id}
                      className={`p-5 flex gap-4 transition-colors hover:bg-muted/10 relative ${
                        unread ? "bg-primary/5 dark:bg-primary/10" : ""
                      }`}
                    >
                      {unread && (
                        <div className="absolute left-2.5 top-1/2 -translate-y-1/2 w-1.5 h-1.5 rounded-full bg-primary" />
                      )}
                      <div className="p-2.5 rounded-lg border border-border/40 bg-card text-muted-foreground flex items-center justify-center shrink-0 h-10 w-10">
                        <Info className="h-5 w-5 text-primary" />
                      </div>
                      <div className="space-y-1 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-sm font-semibold text-foreground leading-tight">{n.message.title}</p>
                          <span className="text-[10px] text-muted-foreground whitespace-nowrap">{timeAgo(n.createdAt)}</span>
                        </div>
                        <p className="text-xs text-muted-foreground leading-normal">{n.message.body}</p>
                      </div>
                    </div>
                  );
                })}
              </div>
              <div className="p-4 border-t border-border/40 bg-muted/10">
                <Button className="w-full text-xs font-semibold h-9 rounded-md" variant="outline" onClick={markAllRead} disabled={unreadCount === 0}>
                  <Check className="mr-2 h-4 w-4" />
                  Mark all as read
                </Button>
              </div>
            </SheetContent>
          </Sheet>

          {/* Theme Toggle */}
          <Button
            variant="outline"
            size="icon-lg"
            className={`${headerCircleButtonClass} relative text-foreground`}
            onClick={() => setTheme(isDark ? "light" : "dark")}
          >
            <Sun className="h-5 w-5 rotate-0 scale-100 transition-all dark:-rotate-90 dark:scale-0" />
            <Moon className="absolute h-5 w-5 rotate-90 scale-0 transition-all dark:rotate-0 dark:scale-100" />
            <span className="sr-only">Toggle theme</span>
          </Button>

          {/* Profile Dropdown */}
          <ProfileDropdown
            user={user}
            onLogout={onLogout}
            profileHref={profileHref}
            trigger={
              <div
                id="profile-dropdown-trigger"
                className="flex cursor-pointer items-center gap-3 rounded-full py-0.5 pl-0.5 pr-1.5 transition-all hover:bg-card/60 hover:ring-2 hover:ring-primary/15 sm:pr-3"
              >
                <HeaderAvatar name={user?.name} email={user?.email} />
                {(user?.name || user?.email) && (
                  <div className="hidden max-w-[140px] flex-col text-left leading-tight sm:flex">
                    <span className="truncate text-sm font-semibold text-foreground">
                      {user?.name || user?.email?.split("@")[0]}
                    </span>
                    {user?.email && (
                      <span className="truncate text-xs text-muted-foreground">
                        {user.email}
                      </span>
                    )}
                  </div>
                )}
              </div>
            }
          />
        </div>
      </div>
    </header>
  )
}
