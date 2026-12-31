import { DashboardLayoutShell } from "@/components/dashboard-layout-shell";
import { UnauthorizedToast } from "@/components/unauthorized-toast";
import { HiddenPageGuard } from "@/components/hidden-page-guard";
import { STATION_NAV, type NavItemConfig } from "@/lib/navigation/station-nav";
import { filterHiddenNav } from "@/lib/navigation/page-visibility";
import { requireTenantPage } from "@/lib/auth/page-guards";
import { hasPermission } from "@/lib/auth/permissions";
import { prisma } from "@/lib/db/client";
import {
  ORGANIZATION_BRAND_SELECT,
  printCompanyFromOrganization,
  type OrganizationBrand,
} from "@/lib/print/org-branding";
import { publicUrlForKey, s3Configured } from "@/lib/storage/s3";
import { parseTenantSettings, type ModuleKey } from "@/lib/tenant/settings";
import { trialWorkspaceNotice } from "@/lib/tenant/workspace-state";
import { getTranslations } from "next-intl/server";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";

export default async function StationDashboardLayout({ children }: { children: React.ReactNode }) {
  const actor = await requireTenantPage(undefined, "STATION");

  const userWithStations = await prisma.tenantUser.findUnique({
    where: { id: actor.userId },
    select: {
      email: true,
      firstName: true,
      lastName: true,
      stations: {
        select: {
          id: true,
          name: true,
          code: true,
          organization: { select: { ...ORGANIZATION_BRAND_SELECT, type: true } }
        },
        orderBy: { name: "asc" },
      },
    },
  });
  if (!userWithStations) redirect("/admin/auth/login");

  let allowedStations = userWithStations.stations || [];
  const hasAssignedStations = allowedStations.length > 0;

  if (!hasAssignedStations) {
    allowedStations = await prisma.station.findMany({
      where: { 
        tenantId: actor.tenantId,
        ...(actor.organizationId ? { organizationId: actor.organizationId } : {})
      },
      select: { 
        id: true, 
        name: true, 
        code: true, 
        organization: { select: { ...ORGANIZATION_BRAND_SELECT, type: true } }
      },
      orderBy: { name: "asc" },
    });
  }

  const jar = await cookies();
  let activeStationId = jar.get("active-station-id")?.value || "all";
  
  const allInternalOrgs = await prisma.organization.findMany({
    where: { tenantId: actor.tenantId, type: "INTERNAL" },
    select: { id: true, ...ORGANIZATION_BRAND_SELECT }
  });

  let isAllowed = activeStationId === "all" || allowedStations.some((s) => s.id === activeStationId);
  if (!isAllowed) {
    // Handle if the ID belongs to an org
    if (allInternalOrgs.some(org => org.id === activeStationId)) {
      isAllowed = true;
    }
  }

  if (!isAllowed) {
    activeStationId = hasAssignedStations ? (allowedStations[0]?.id || "all") : "all";
  }

  let orgInfo: OrganizationBrand | null = null;
  if (activeStationId !== "all") {
    const activeStation = await prisma.station.findUnique({
      where: { id: activeStationId },
      select: { organization: { select: ORGANIZATION_BRAND_SELECT } }
    });
    if (activeStation?.organization) {
      orgInfo = activeStation.organization;
    } else {
      // It might be an organization ID
      const org = allInternalOrgs.find(o => o.id === activeStationId);
      if (org) orgInfo = org;
    }
  }
  
  if (!orgInfo && actor.organizationId) {
    orgInfo = await prisma.organization.findUnique({
      where: { id: actor.organizationId },
      select: ORGANIZATION_BRAND_SELECT
    });
  }

  if (!orgInfo) {
    const internalOrg = await prisma.organization.findFirst({
      where: { tenantId: actor.tenantId, type: "INTERNAL" },
      select: ORGANIZATION_BRAND_SELECT
    });
    if (internalOrg) {
      orgInfo = internalOrg;
    } else {
      const firstOrg = allowedStations.find((s) => s.organization?.name)?.organization;
      if (firstOrg) orgInfo = firstOrg;
    }
  }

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
    },
  });
  if (!tenant || tenant.status !== "ACTIVE") redirect("/maintenance");

  // Check if Station is enabled
  if (!tenant.activeModules.includes("STATION")) {
    if (tenant.activeModules.includes("FLEET")) {
      redirect("/admin");
    } else {
      redirect("/admin/auth/login?error=no_access");
    }
  }

  const tNav = await getTranslations("nav");
  const settings = parseTenantSettings(tenant?.settingsJson);
  const trialNotice = trialWorkspaceNotice({
    trialEndsAt: tenant.trialEndsAt,
    hasActiveSubscription: tenant.subscriptions.length > 0,
  });
  const enabled = Array.from(new Set([
    ...settings.enabledModules,
    ...(tenant?.activeModules?.map(m => m.toLowerCase() as ModuleKey) || [])
  ]));
  
  let finalTitle = tenant?.name ?? "Tenant";
  const tenantLogoUrl = settings.logoKey?.startsWith("http")
    ? settings.logoKey
    : settings.logoKey && s3Configured()
    ? publicUrlForKey(settings.logoKey)
    : null;
  let finalLogoUrl = tenantLogoUrl;

  if (orgInfo) {
    finalTitle = orgInfo.name;
    finalLogoUrl = orgInfo.logoKey?.startsWith("http")
      ? orgInfo.logoKey
      : orgInfo.logoKey && s3Configured()
      ? publicUrlForKey(orgInfo.logoKey)
      : tenantLogoUrl;
  }
  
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
      }
    };
  });
  
  const mapNavItem = (n: NavItemConfig): any => {
    return {
      href: n.href,
      title: n.title,
      icon: n.icon,
      children: n.children
        ? n.children
            .filter((c) => (c.module === null || enabled.includes(c.module)) && (!c.permission || hasPermission(actor, c.permission as any)))
            .map((c) => ({
              href: c.href,
              title: c.title,
              icon: c.icon,
            }))
        : undefined,
    };
  };

  const nav = STATION_NAV.filter(
    (n) => (n.module === null || enabled.includes(n.module)) && (!n.permission || hasPermission(actor, n.permission as any))
  ).map(mapNavItem).filter((n) => !n.children || n.children.length > 0);
  const visibleNav = filterHiddenNav(nav, settings.hiddenStationPages);

  const label = `${userWithStations.firstName ?? ""} ${userWithStations.lastName ?? ""}`.trim() || userWithStations.email;
  return (
    <DashboardLayoutShell
      title={finalTitle}
      logoUrl={finalLogoUrl}
      navItems={visibleNav}
      user={{ name: label, email: userWithStations.email }}
      roleLabel="Tenant Admin"
      logoutEndpoint="/api/auth/logout"
      logoutRedirect="/"
      logoutContext="tenant-admin"
      stations={mappedStations}
      internalOrganizations={internalOrganizations}
      activeStationId={activeStationId}
      enabledModules={enabled}
      tenant={{
        name: tenant.name,
        slug: tenant.slug,
        logoUrl: tenantLogoUrl,
        email: tenant.companyEmail,
        phone: tenant.companyPhone,
        address:
          [tenant.addressLine1, tenant.addressLine2, tenant.city, tenant.region]
            .filter(Boolean)
            .join(", ") || null,
      }}
      printCompany={orgInfo ? printCompanyFromOrganization(orgInfo) : undefined}
      profileHref="/admin/station/profile"
      notices={trialNotice ? [trialNotice] : undefined}
    >
      <UnauthorizedToast />
      <HiddenPageGuard hidden={settings.hiddenStationPages} home="/admin/station">
        {children}
      </HiddenPageGuard>
    </DashboardLayoutShell>
  );
}

