"use client";

import { AppSidebar } from "@/components/sections/app-sidebar";
import HeaderV2 from "@/components/sections/header-v2";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";
import { useEffect, useMemo, useState } from "react";
import { usePathname } from "next/navigation";
import type { NavItem } from "@/components/sections/main-nav";
import { NavSearchCommand } from "@/components/sections/nav-search-command";
import { PrintCompanyProvider, type PrintCompanyInfo } from "@/components/print/print-company-context";
import { WorkspaceNoticeList } from "@/components/tenant/workspace-notice";
import type { WorkspaceNotice } from "@/lib/tenant/workspace-state";
import { apiPost } from "@/lib/client/api";
import { lensForPath, type LensId, type LensNav } from "@/lib/workspace/lens";
import { canonicalHref } from "@/lib/workspace/routes";
import { LensSwitcher } from "@/components/workspace/lens-switcher";
import { ScopeChip, type ScopeChipOrg, type ScopeChipStation } from "@/components/workspace/scope-chip";
import { MobileTabBar } from "@/components/workspace/mobile-tab-bar";

/** UX-003: the tenant workspace shell (lenses, scope chip, phone tab bar). */
export type WorkspaceShellProps = {
  lenses: LensNav[];
  /** Lens for pages that are in no lens's nav (detail pages of the module). */
  defaultLens: LensId;
  scope?: { active: string; stations: ScopeChipStation[]; orgs: ScopeChipOrg[] };
};

function allHrefs(items: NavItem[]): string[] {
  return items.flatMap((i) => [...(i.href ? [i.href] : []), ...(i.children ? allHrefs(i.children) : [])]);
}

interface DashboardLayoutShellProps {
  children: React.ReactNode;
  navItems: NavItem[];
  title: string;
  logoUrl?: string | null;
  user: {
    name: string;
    email: string;
  };
  roleLabel: string;
  logoutEndpoint: string;
  logoutRedirect: string;
  logoutContext: "platform" | "tenant-admin" | "client";
  stations?: { id: string; name: string; code: string; organization?: { name: string | null; slug: string | null; logoUrl: string | null; type: string | null } }[];
  tenant?: {
    name: string;
    slug: string;
    logoUrl: string | null;
    email?: string | null;
    phone?: string | null;
    address?: string | null;
  };
  printCompany?: PrintCompanyInfo;
  activeStationId?: string;
  enabledModules?: string[];
  internalOrganizations?: { id: string; name: string; slug: string | null; logoUrl: string | null }[];
  profileHref?: string;
  notices?: WorkspaceNotice[];
  headerActions?: React.ReactNode;
  workspace?: WorkspaceShellProps;
}

export function DashboardLayoutShell({
  children,
  navItems,
  title,
  logoUrl,
  user,
  roleLabel,
  logoutEndpoint,
  logoutRedirect,
  logoutContext,
  stations,
  activeStationId,
  enabledModules,
  internalOrganizations,
  tenant,
  printCompany,
  profileHref,
  notices = [],
  headerActions,
  workspace,
}: DashboardLayoutShellProps) {
  const [searchOpen, setSearchOpen] = useState(false);
  const rawPathname = usePathname();
  const pathname = rawPathname ? canonicalHref(rawPathname) : rawPathname;
  const lenses = workspace?.lenses;
  const activeLensId = lenses ? lensForPath(pathname, lenses, workspace.defaultLens) : null;
  const activeLens = lenses?.find((l) => l.id === activeLensId) ?? lenses?.[0];
  const sidebarItems: NavItem[] = activeLens ? activeLens.items : navItems;
  // ⌘K searches every lens, not only the one on screen.
  const searchItems: NavItem[] = useMemo(
    () => (lenses ? lenses.flatMap((l) => [{ isSection: true, label: l.title }, ...l.items]) : navItems),
    [lenses, navItems],
  );
  const quick = useMemo(() => {
    if (!lenses) return null;
    const hrefs = lenses.flatMap((l) => allHrefs(l.items));
    const todayHref = hrefs.find((h) => h === "/admin/command/today") ?? activeLens?.home ?? lenses[0]?.home ?? "/admin";
    const inboxHref =
      hrefs.find((h) => h === `/admin/${workspace?.defaultLens}/notifications`) ??
      hrefs.find((h) => h.endsWith("/notifications")) ??
      null;
    return { todayHref, inboxHref };
  }, [lenses, activeLens, workspace?.defaultLens]);
  const scopeChip = workspace?.scope ? (
    <ScopeChip active={workspace.scope.active} stations={workspace.scope.stations} orgs={workspace.scope.orgs} />
  ) : null;
  const [logOutModal, setLogOutModal] = useState(false);
  const [isLoggingOut, setIsLoggingOut] = useState(false);

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.key === "k" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        setSearchOpen((open) => !open);
      }
    };
    document.addEventListener("keydown", down);
    return () => document.removeEventListener("keydown", down);
  }, []);

  const handleLogout = async () => {
    setIsLoggingOut(true);
    try {
      await apiPost(logoutEndpoint, {}, { headers: { "x-logout-context": logoutContext } });
      // UX-012: pages kept for offline use are dropped at sign-out (shared phones).
      navigator.serviceWorker?.controller?.postMessage({ type: "opstrack:clear-pages" });
      window.location.assign(logoutRedirect);
    } catch (error) {
      console.error(error);
    } finally {
      setIsLoggingOut(false);
      setLogOutModal(false);
    }
  };

  return (
    <SidebarProvider>
      <div className="relative min-h-screen overflow-hidden bg-background flex w-full">
        <AppSidebar
          items={sidebarItems}
          subtitle={activeLens?.title}
          mobileTop={
            lenses ? (
              <>
                <LensSwitcher lenses={lenses} activeLens={activeLensId} variant="stack" />
                {scopeChip}
              </>
            ) : undefined
          }
          title={title}
          logoUrl={logoUrl}
          roleLabel={roleLabel}
          userLabel={user.name}
          context={logoutContext}
          enabledModules={enabledModules}
          stations={stations}
          tenant={tenant}
          internalOrganizations={internalOrganizations}
        />

        <SidebarInset className="bg-background overflow-hidden">
          <HeaderV2
            user={{ name: user.name, email: user.email }}
            onSearchClick={() => setSearchOpen(true)}
            onLogout={() => setLogOutModal(true)}
            stations={stations}
            activeStationId={activeStationId}
            profileHref={profileHref}
            extraActions={headerActions}
            inboxEnabled={logoutContext === "tenant-admin"}
            leading={
              lenses ? (
                <>
                  <LensSwitcher lenses={lenses} activeLens={activeLensId} />
                  {scopeChip}
                </>
              ) : undefined
            }
          />

          <main className={`flex-1 p-4 md:p-8 bg-white dark:bg-black h-full${lenses ? " pb-24 md:pb-8" : ""}`}>
            <PrintCompanyProvider
              value={
                printCompany ?? {
                  name: tenant?.name ?? title,
                  slug: tenant?.slug ?? null,
                  logoUrl: tenant?.logoUrl ?? logoUrl ?? null,
                  email: tenant?.email ?? null,
                  phone: tenant?.phone ?? null,
                  address: tenant?.address ?? null,
                }
              }
            >
              <div className="flex flex-col gap-6">
                <WorkspaceNoticeList notices={notices} />
                {children}
              </div>
            </PrintCompanyProvider>
          </main>

          {/* Controlled AlertDialog */}
          <AlertDialog open={logOutModal} onOpenChange={setLogOutModal}>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle className="font-bold text-card-foreground">
                  Do you want to log out?
                </AlertDialogTitle>
                <AlertDialogDescription>
                  This action cannot be undone. Your session will be destroyed and you will need to sign in again to access this page.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel disabled={isLoggingOut} onClick={() => setLogOutModal(false)}>
                  Cancel
                </AlertDialogCancel>
                <Button onClick={handleLogout} variant={"destructive"} className="text-white" disabled={isLoggingOut}>
                  {isLoggingOut ? "Logging out..." : "Logout"}
                </Button>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>

          <NavSearchCommand
            open={searchOpen}
            onOpenChange={setSearchOpen}
            navItems={searchItems}
            entitySearch={logoutContext === "tenant-admin"}
          />
          {quick ? (
            <MobileTabBar todayHref={quick.todayHref} inboxHref={quick.inboxHref} onSearch={() => setSearchOpen(true)} />
          ) : null}
        </SidebarInset>
      </div>
    </SidebarProvider>
  );
}
