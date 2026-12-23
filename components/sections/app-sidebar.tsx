"use client";

import { ScrollArea } from "@/components/ui/scroll-area";
import { Sidebar, SidebarContent, SidebarHeader, SidebarMenu, SidebarMenuItem, SidebarMenuButton, useSidebar } from "@/components/ui/sidebar";
import { useState, useMemo } from "react";
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { NavItem, NavMain } from "./main-nav";
import { ChevronsUpDown as ArrowUpDownIcon, Building as Building01Icon, CircleCheck as CheckmarkCircle01Icon, Truck as TruckDeliveryIcon } from "lucide-react";
import { AppIcon } from "@/components/ui/app-icon";
import Image from 'next/image';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { canonicalHref } from '@/lib/workspace/routes';

export function isStationAdminPath(pathname: string | null): boolean {
  if (!pathname) return false;
  return pathname === "/admin/station" || pathname.startsWith("/admin/station/");
}


interface AppSidebarProps {
  items: NavItem[];
  title: string;
  logoUrl?: string | null;
  roleLabel: string;
  userLabel: string;
  context?: "platform" | "tenant-admin" | "client";
  enabledModules?: string[];
  stations?: { id: string; name: string; code: string; organization?: { name: string | null; slug: string | null; logoUrl: string | null; type: string | null } }[];
  tenant?: { name: string; slug: string; logoUrl: string | null };
  internalOrganizations?: { id: string; name: string; slug: string | null; logoUrl: string | null }[];
  /** UX-003: subtitle under the title (the active lens); defaults to the module name. */
  subtitle?: string;
  /** UX-003: shown above the nav below the lg breakpoint, where the header has no room (lens switcher, scope chip). */
  mobileTop?: React.ReactNode;
}

export function AppSidebar({ items, title, logoUrl, roleLabel, userLabel, context, enabledModules, stations = [], tenant, internalOrganizations: explicitInternalOrgs, subtitle, mobileTop }: AppSidebarProps) {
  const { isMobile, setOpenMobile } = useSidebar();
  const [openCommand, setOpenCommand] = useState(false);
  const rawPathname = usePathname();
  // UX-003: old and new URLs name the same page; compare on the new form.
  const pathname = rawPathname ? canonicalHref(rawPathname) : rawPathname;
  const isFleet =
    !!pathname?.startsWith("/admin") &&
    !pathname.startsWith("/admin/auth") &&
    !isStationAdminPath(pathname);
  const moduleName = subtitle ?? (isFleet ? "Fleet Management" : "Station Management");

  const showStationSwitch = context !== "platform" && (!enabledModules || enabledModules.includes("operations") || enabledModules.includes("stations") || enabledModules.includes("station"));
  const showFleetSwitch = context !== "platform" && (!enabledModules || enabledModules.includes("fleet"));
  const showDropdown = context !== "platform" && (showStationSwitch && showFleetSwitch);
  
  const internalOrganizations = useMemo(() => {
    if (explicitInternalOrgs && explicitInternalOrgs.length > 0) {
      return explicitInternalOrgs;
    }

    const orgMap = new Map<string, { id: string; name: string; slug: string | null; logoUrl: string | null }>();
    
    for (const s of stations) {
      if (s.organization && s.organization.type === "INTERNAL" && s.organization.name) {
        const key = s.organization.name;
        if (!orgMap.has(key)) {
          // Fallback to storing the first station's ID as the organization "id" for switching
          orgMap.set(key, {
            id: s.id,
            name: s.organization.name,
            slug: s.organization.slug || null,
            logoUrl: s.organization.logoUrl || null,
          });
        }
      }
    }
    
    return Array.from(orgMap.values());
  }, [stations, explicitInternalOrgs]);

  return (
    <Sidebar className="px-0 h-full [&_[data-slot=sidebar-inner]]:h-full">
      <div className="flex flex-col gap-4">
        {/* ---------------- Header ---------------- */}
        <SidebarHeader>
          <SidebarMenu>
            <SidebarMenuItem>
              {showDropdown ? (
                <>
                  <SidebarMenuButton
                    size="lg"
                    onClick={() => setOpenCommand(true)}
                    className="bg-muted/40 hover:bg-muted/60 dark:bg-muted/20 dark:hover:bg-muted/30 border border-border/50 transition-colors"
                  >
                    {logoUrl ? (
                      <div className="flex aspect-square size-8 items-center justify-center overflow-hidden rounded-md border border-border/40 bg-background">
                        <img
                          src={logoUrl}
                          alt={`${title} Logo`}
                          className="size-8 object-contain"
                        />
                      </div>
                    ) : (
                      <div className="flex aspect-square size-8 items-center justify-center rounded-md border border-border/40 bg-primary/10 text-primary">
                        <AppIcon icon={Building01Icon} size={16} strokeWidth={2} className="size-4" />
                      </div>
                    )}
                    <div className="grid flex-1 text-left text-sm leading-tight">
                      <span className="truncate font-bold">{title}</span>
                      <span className="truncate text-xs text-muted-foreground">{moduleName}</span>
                    </div>
                    <AppIcon icon={ArrowUpDownIcon} size={16} strokeWidth={2} className="ml-auto size-4" />
                  </SidebarMenuButton>

                  <CommandDialog open={openCommand} onOpenChange={setOpenCommand} title="Switch Module" description="Select a module or organization">
                    <Command>
                      <CommandInput placeholder="Search organization or module..." />
                      <CommandList>
                        <CommandEmpty>No results found.</CommandEmpty>
                        {showFleetSwitch && (
                          <CommandGroup heading="Fleet Organisation">
                            <CommandItem 
                              onSelect={() => { setOpenCommand(false); window.location.href = "/admin/fleet"; }}
                              className="flex items-center gap-2.5 py-2 cursor-pointer"
                            >
                              {tenant?.logoUrl ? (
                                <img src={tenant.logoUrl} alt="" className="h-8 w-8 object-contain" />
                              ) : (
                                <AppIcon icon={TruckDeliveryIcon} size={16} strokeWidth={2} className="h-4 w-4 text-muted-foreground" />
                              )}
                              <div className="flex flex-col flex-1">
                                <span className="font-extrabold">{tenant?.name ?? "Admin Fleet"}</span>
                                {tenant?.slug && (
                                  <span className="text-sm text-muted-foreground">{tenant.slug}</span>
                                )}
                              </div>
                              {isFleet && <AppIcon icon={CheckmarkCircle01Icon} size={16} strokeWidth={2} className="ml-auto h-4 w-4 text-primary" />}
                            </CommandItem>
                          </CommandGroup>
                        )}
                        {showStationSwitch && internalOrganizations.length > 0 && (
                          <CommandGroup heading="Managed Organisation">
                            {internalOrganizations.map((org) => {
                              const isActiveOrg = !isFleet && org.name === title;
                              return (
                                <CommandItem 
                                  key={org.slug || org.name} 
                                  onSelect={() => {
                                    setOpenCommand(false);
                                    // UX-003: the scope is set through the URL; the proxy
                                    // remembers it in a server-set cookie and the layout checks it.
                                    window.location.href = `/admin/station?scope=org:${encodeURIComponent(org.id)}`;
                                  }}
                                  className="flex items-center gap-2.5 py-2 cursor-pointer"
                                >
                                  {org.logoUrl ? (
                                    <img src={org.logoUrl} alt="" className="h-8 w-8 object-contain" />
                                  ) : (
                                    <AppIcon icon={Building01Icon} size={16} strokeWidth={2} className="h-4 w-4 text-muted-foreground" />
                                  )}
                                  <div className="flex flex-col flex-1">
                                    <span className="font-extrabold">{org.name}</span>
                                    {org.slug && (
                                      <span className="text-sm text-muted-foreground">{org.slug}</span>
                                    )}
                                  </div>
                                  {isActiveOrg && <AppIcon icon={CheckmarkCircle01Icon} size={16} strokeWidth={2} className="ml-auto h-4 w-4 text-primary" />}
                                </CommandItem>
                              );
                            })}
                          </CommandGroup>
                        )}
                      </CommandList>
                    </Command>
                  </CommandDialog>
                </>
              ) : (
                <SidebarMenuButton
                  size="lg"
                  className="bg-muted/40 hover:bg-muted/60 dark:bg-muted/20 dark:hover:bg-muted/30 border border-border/50 transition-colors"
                >
                  {logoUrl && (
                    <div className="flex aspect-square size-8 items-center justify-center overflow-hidden rounded-md">
                      <img
                        src={logoUrl}
                        alt={`${title} Logo`}
                        className="size-8 object-contain"
                      />
                    </div>
                  )}
                  <div className="grid flex-1 text-left text-sm leading-tight">
                    <span className="truncate font-medium">{title}</span>
                    <span className="truncate text-xs text-muted-foreground">
                      {context === "platform" ? "Platform Administration" : moduleName}
                    </span>
                  </div>
                </SidebarMenuButton>
              )}
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarHeader>

        {/* ---------------- Content ---------------- */}
        <SidebarContent className="overflow-hidden">
          <ScrollArea className="h-[calc(100vh-100px)]">
            <div
              className="px-4"
              // UX-003: on phones the sidebar is a sheet; close it once a link is followed.
              onClickCapture={(e) => {
                if (isMobile && (e.target as HTMLElement).closest("a[href]")) setOpenMobile(false);
              }}
            >
              {mobileTop ? <div className="mb-4 flex flex-col gap-3 lg:hidden">{mobileTop}</div> : null}
              <NavMain items={items} />
            </div>
          </ScrollArea>
        </SidebarContent>
      </div>
    </Sidebar>
  );
}
