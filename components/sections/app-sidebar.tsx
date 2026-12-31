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
import { HugeiconsIcon } from "@hugeicons/react";
import {
  Building01Icon,
  CheckmarkCircle01Icon,
  TruckDeliveryIcon,
  ArrowUpDownIcon,
} from "@hugeicons/core-free-icons";
import { NavItem, NavMain } from "./main-nav";
import Image from 'next/image';
import Link from 'next/link';
import { usePathname } from 'next/navigation';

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
}

export function AppSidebar({ items, title, logoUrl, roleLabel, userLabel, context, enabledModules, stations = [], tenant, internalOrganizations: explicitInternalOrgs }: AppSidebarProps) {
  const { isMobile } = useSidebar();
  const [openCommand, setOpenCommand] = useState(false);
  const pathname = usePathname();
  const isFleet =
    !!pathname?.startsWith("/admin") &&
    !pathname.startsWith("/admin/auth") &&
    !isStationAdminPath(pathname);
  const moduleName = isFleet ? "Fleet Management" : "Station Management";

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
    <Sidebar
      variant="floating"
      className="h-full p-0 [&_[data-slot=sidebar-inner]]:h-full [&_[data-slot=sidebar-inner]]:rounded-none [&_[data-slot=sidebar-inner]]:rounded-r-[26px] [&_[data-slot=sidebar-inner]]:border-0 [&_[data-slot=sidebar-inner]]:shadow-sm"
    >
      <div className="flex flex-col gap-4">
        {/* ---------------- Header ---------------- */}
        <SidebarHeader className="px-3 pt-3 pb-1">
          <SidebarMenu>
            <SidebarMenuItem>
              {showDropdown ? (
                <>
                  <SidebarMenuButton
                    size="lg"
                    onClick={() => setOpenCommand(true)}
                    className="h-14 gap-3 rounded-[18px] border border-sidebar-border/80 bg-sidebar-accent/60 px-2.5 text-sidebar-foreground shadow-xs transition-all duration-200 hover:bg-sidebar-accent"
                  >
                    {logoUrl ? (
                      <div className="flex aspect-square size-10 shrink-0 items-center justify-center overflow-hidden rounded-full bg-white p-1 shadow-xs ring-1 ring-black/5">
                        <img
                          src={logoUrl}
                          alt={`${title} Logo`}
                          className="size-full object-contain"
                        />
                      </div>
                    ) : (
                      <div className="flex aspect-square size-10 shrink-0 items-center justify-center rounded-full bg-[image:var(--primary-gradient)] text-primary-foreground shadow-xs">
                        <HugeiconsIcon icon={Building01Icon} size={18} strokeWidth={2} className="size-[18px]" />
                      </div>
                    )}
                    <div className="grid flex-1 text-left text-sm leading-tight">
                      <span className="truncate font-semibold tracking-tight text-sidebar-foreground">{title}</span>
                      <span className="truncate text-xs text-sidebar-foreground/60">{moduleName}</span>
                    </div>
                    <span className="ml-auto flex size-7 shrink-0 items-center justify-center rounded-full bg-white/10 text-sidebar-foreground/75">
                      <HugeiconsIcon icon={ArrowUpDownIcon} size={14} strokeWidth={2} className="size-3.5" />
                    </span>
                  </SidebarMenuButton>

                  <CommandDialog open={openCommand} onOpenChange={setOpenCommand} title="Switch Module" description="Select a module or organization">
                    <Command>
                      <CommandInput placeholder="Search organization or module..." />
                      <CommandList>
                        <CommandEmpty>No results found.</CommandEmpty>
                        {showFleetSwitch && (
                          <CommandGroup heading="Fleet Organisation">
                            <CommandItem 
                              onSelect={() => { setOpenCommand(false); window.location.href = "/admin"; }}
                              className="flex items-center gap-2.5 py-2 cursor-pointer"
                            >
                              {tenant?.logoUrl ? (
                                <img src={tenant.logoUrl} alt="" className="h-8 w-8 object-contain" />
                              ) : (
                                <HugeiconsIcon icon={TruckDeliveryIcon} size={16} strokeWidth={2} className="h-4 w-4 text-muted-foreground" />
                              )}
                              <div className="flex flex-col flex-1">
                                <span className="font-extrabold">{tenant?.name ?? "Admin Fleet"}</span>
                                {tenant?.slug && (
                                  <span className="text-sm text-muted-foreground">{tenant.slug}</span>
                                )}
                              </div>
                              {isFleet && <HugeiconsIcon icon={CheckmarkCircle01Icon} size={16} strokeWidth={2} className="ml-auto h-4 w-4 text-primary" />}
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
                                    // Setting active-org-id or if it expects a station, we just pass the ID.
                                    // The dashboard layout will handle if the ID belongs to an org.
                                    document.cookie = `active-station-id=${org.id}; path=/;`;
                                    window.location.href = "/admin/station";
                                  }}
                                  className="flex items-center gap-2.5 py-2 cursor-pointer"
                                >
                                  {org.logoUrl ? (
                                    <img src={org.logoUrl} alt="" className="h-8 w-8 object-contain" />
                                  ) : (
                                    <HugeiconsIcon icon={Building01Icon} size={16} strokeWidth={2} className="h-4 w-4 text-muted-foreground" />
                                  )}
                                  <div className="flex flex-col flex-1">
                                    <span className="font-extrabold">{org.name}</span>
                                    {org.slug && (
                                      <span className="text-sm text-muted-foreground">{org.slug}</span>
                                    )}
                                  </div>
                                  {isActiveOrg && <HugeiconsIcon icon={CheckmarkCircle01Icon} size={16} strokeWidth={2} className="ml-auto h-4 w-4 text-primary" />}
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
                  className="h-14 gap-3 rounded-[18px] border border-sidebar-border/80 bg-sidebar-accent/60 px-2.5 text-sidebar-foreground shadow-xs transition-all duration-200 hover:bg-sidebar-accent"
                >
                  {logoUrl && (
                    <div className="flex aspect-square size-10 shrink-0 items-center justify-center overflow-hidden rounded-full bg-white p-1 shadow-xs ring-1 ring-black/5">
                      <img
                        src={logoUrl}
                        alt={`${title} Logo`}
                        className="size-full object-contain"
                      />
                    </div>
                  )}
                  <div className="grid flex-1 text-left text-sm leading-tight">
                    <span className="truncate font-semibold tracking-tight text-sidebar-foreground">{title}</span>
                    <span className="truncate text-xs text-sidebar-foreground/60">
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
            <div className="px-4">
              <NavMain items={items} />
            </div>
          </ScrollArea>
        </SidebarContent>
      </div>
    </Sidebar>
  );
}
