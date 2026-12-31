import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { prisma } from "@/lib/db/client";
import { requireTenantPage } from "@/lib/auth/page-guards";
import { parseTenantSettings } from "@/lib/tenant/settings";
import { trialWorkspaceNotice } from "@/lib/tenant/workspace-state";
import { DashboardLayoutShell } from "@/components/dashboard-layout-shell";
import { publicUrlForKey, s3Configured } from "@/lib/storage/s3";
import { UnauthorizedToast } from "@/components/unauthorized-toast";
import { HiddenPageGuard } from "@/components/hidden-page-guard";
import { FLEET_NAV } from "@/lib/navigation/fleet-nav";
import { filterHiddenNav } from "@/lib/navigation/page-visibility";

export default async function FleetDashboardLayout({ children }: { children: React.ReactNode }) {
  const actor = await requireTenantPage(undefined, "FLEET");

  const user = await prisma.tenantUser.findUnique({
    where: { id: actor.userId },
    select: { email: true, firstName: true, lastName: true, fleetPermissions: true },
  });
  if (!user) redirect("/admin/auth/login");

  const tenant = await prisma.tenant.findUnique({
    where: { id: actor.tenantId },
    select: { 
      name: true, 
      slug: true, 
      status: true, 
      settingsJson: true, 
      activeModules: true,
      companyEmail: true,
      companyPhone: true,
      addressLine1: true,
      addressLine2: true,
      city: true,
      region: true,
      trialEndsAt: true,
      subscriptions: {
        where: { status: "ACTIVE", endDate: { gt: new Date() } },
        select: { id: true },
        take: 1,
      },
      modules: {
        where: { status: "ACTIVE" }
      }
    },
  });
  if (!tenant || tenant.status !== "ACTIVE") redirect("/maintenance");

  // Check if Fleet is enabled either in relational modules or legacy activeModules
  const hasFleetModule = tenant.modules.some(m => m.module === "FLEET") || tenant.activeModules.includes("FLEET");
  const hasStationModule = tenant.modules.some(m => m.module === "STATION") || tenant.activeModules.includes("STATION");
  
  if (!hasFleetModule) {
    if (hasStationModule) {
      redirect("/admin/station");
    } else {
      redirect("/admin/auth/login?error=no_access");
    }
  }
  const settings = parseTenantSettings(tenant.settingsJson);
  const trialNotice = trialWorkspaceNotice({
    trialEndsAt: tenant.trialEndsAt,
    hasActiveSubscription: tenant.subscriptions.length > 0,
  });
  
  const logoUrl =
    settings.logoKey?.startsWith("http")
      ? settings.logoKey
      : settings.logoKey && s3Configured()
      ? publicUrlForKey(settings.logoKey)
      : null;

  // Fetch stations for the command modal switcher
  const userWithStations = await prisma.tenantUser.findUnique({
    where: { id: actor.userId },
    select: {
      stations: {
        select: {
          id: true,
          name: true,
          code: true,
          organization: { select: { name: true, slug: true, logoKey: true, type: true } },
        },
        orderBy: { name: "asc" },
      },
    },
  });

  let allowedStations = userWithStations?.stations || [];
  if (allowedStations.length === 0) {
    allowedStations = await prisma.station.findMany({
      where: { tenantId: actor.tenantId },
      select: {
        id: true,
        name: true,
        code: true,
        organization: { select: { name: true, slug: true, logoKey: true, type: true } },
      },
      orderBy: { name: "asc" },
    });
  }

  const allInternalOrgs = await prisma.organization.findMany({
    where: { tenantId: actor.tenantId, type: "INTERNAL" },
    select: { id: true, name: true, slug: true, logoKey: true },
    orderBy: { name: "asc" }
  });

  const internalOrganizations = allInternalOrgs.map(org => ({
    id: org.id,
    name: org.name,
    slug: org.slug || null,
    logoUrl: org.logoKey?.startsWith("http")
      ? org.logoKey
      : (org.logoKey && s3Configured() ? publicUrlForKey(org.logoKey) : null)
  }));

  const mappedStations = allowedStations.map(s => {
    let sLogoUrl = null;
    if (s.organization?.logoKey) {
      sLogoUrl = s.organization.logoKey.startsWith("http")
        ? s.organization.logoKey
        : (s3Configured() ? publicUrlForKey(s.organization.logoKey) : null);
    }
    return {
      id: s.id,
      name: s.name,
      code: s.code,
      organization: {
        name: s.organization?.name || null,
        slug: s.organization?.slug || null,
        logoUrl: sLogoUrl,
        type: s.organization?.type || null
      },
    };
  });
  
  // Fleet nav must not inherit station permissions (e.g. tenant.users:read).
  const fleetPermSet = new Set(user.fleetPermissions);
  const canSeeNav = (permission: string | string[] | null | undefined) => {
    if (!permission) return true;
    if (actor.isOwner) return true;
    const keys = Array.isArray(permission) ? permission : [permission];
    return keys.some((key) => fleetPermSet.has(key));
  };

  const nav = FLEET_NAV.map((n: any) => {
    const children = n.children
      ? n.children
          .filter((c: any) => canSeeNav(c.permission))
          .map((c: any) => ({
            href: c.href,
            title: c.title,
            icon: c.icon,
          }))
      : undefined;

    if (n.children && (!children || children.length === 0)) {
      return null;
    }

    if (!n.children && !canSeeNav(n.permission)) {
      return null;
    }

    return {
      href: n.href,
      title: n.title,
      icon: n.icon,
      children: children?.length ? children : undefined,
    };
  }).filter(Boolean) as any[];
  const visibleNav = filterHiddenNav(nav, settings.hiddenFleetPages);

  const label = `${user.firstName ?? ""} ${user.lastName ?? ""}`.trim() || user.email;
  return (
    <DashboardLayoutShell
      title={tenant.name ?? "Tenant"}
      logoUrl={logoUrl}
      navItems={visibleNav}
      user={{ name: label, email: user.email }}
      roleLabel="Fleet Manager"
      logoutEndpoint="/api/auth/logout"
      logoutRedirect="/admin/auth/login"
      logoutContext="tenant-admin"
      stations={mappedStations}
      internalOrganizations={internalOrganizations}
      enabledModules={Array.from(new Set([
        ...settings.enabledModules,
        ...(tenant.activeModules?.map((m: string) => m.toLowerCase()) || []),
        ...(tenant.modules?.map((m: any) => m.module.toLowerCase()) || [])
      ]))}
      tenant={{
        name: tenant.name,
        slug: tenant.slug,
        logoUrl: logoUrl,
        email: tenant.companyEmail,
        phone: tenant.companyPhone,
        address:
          [tenant.addressLine1, tenant.addressLine2, tenant.city, tenant.region]
            .filter(Boolean)
            .join(", ") || null,
      }}
      profileHref="/admin/profile"
      notices={trialNotice ? [trialNotice] : undefined}
    >
      <UnauthorizedToast />
      <HiddenPageGuard hidden={settings.hiddenFleetPages} home="/admin">
        {children}
      </HiddenPageGuard>
    </DashboardLayoutShell>
  );
}
