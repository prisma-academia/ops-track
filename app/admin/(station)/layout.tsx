import { DashboardLayoutShell } from "@/components/dashboard-layout-shell";
import { AnnouncementBanners } from "@/components/tenant/announcement-banners";
import { LegalAcceptanceBanner } from "@/components/tenant/legal-acceptance-banner";
import { WhatsNew } from "@/components/tenant/whats-new";
import { UnauthorizedToast } from "@/components/unauthorized-toast";
import { PlanLimitDialog } from "@/components/billing/plan-limit-dialog";
import { TenantAccentStyle } from "@/components/tenant/tenant-accent";
import { requireTenantPage } from "@/lib/auth/page-guards";
import { prisma } from "@/lib/db/client";
import {
  ORGANIZATION_BRAND_SELECT,
  printCompanyFromOrganization,
  type OrganizationBrand,
} from "@/lib/print/org-branding";
import { publicUrlForKey, s3Configured } from "@/lib/storage/s3";
import { parseTenantSettings, type ModuleKey } from "@/lib/tenant/settings";
import { trialWorkspaceNotice } from "@/lib/tenant/workspace-state";
import { billingWorkspaceNotice } from "@/lib/billing/notice";
import { selfServeBillingEnabled } from "@/lib/billing/access";
import { redirect } from "next/navigation";
import { loadWorkspaceAccess } from "@/lib/workspace/nav-server";
import { requestedScope } from "@/lib/workspace/scope-server";
import { formatScope, validateScope } from "@/lib/workspace/scope";

// UX-003: the navigation lives in one catalogue for every lens (lib/workspace/nav.ts).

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
          organizationId: true,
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
        organizationId: true,
        organization: { select: { ...ORGANIZATION_BRAND_SELECT, type: true } }
      },
      orderBy: { name: "asc" },
    });
  }

  const allInternalOrgs = await prisma.organization.findMany({
    where: { tenantId: actor.tenantId, type: "INTERNAL" },
    select: { id: true, ...ORGANIZATION_BRAND_SELECT }
  });

  // UX-003: the scope chip's choice (URL, then remembered cookie), checked
  // against the stations and organisations this person may see.
  const scope = validateScope(await requestedScope(), {
    stations: allowedStations,
    orgs: allInternalOrgs,
    lockedOrgId: actor.organizationId,
    hasAssignedStations,
  });
  const activeStationId = scope.kind === "all" ? "all" : scope.id;

  let orgInfo: OrganizationBrand | null = null;
  if (scope.kind === "station") {
    const activeStation = await prisma.station.findUnique({
      where: { id: scope.id },
      select: { organization: { select: ORGANIZATION_BRAND_SELECT } }
    });
    if (activeStation?.organization) orgInfo = activeStation.organization;
  } else if (scope.kind === "org") {
    orgInfo = allInternalOrgs.find((o) => o.id === scope.id) ?? null;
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
      redirect("/admin/fleet");
    } else {
      redirect("/admin/auth/login?error=no_access");
    }
  }

  const settings = parseTenantSettings(tenant?.settingsJson);
  // BIL-012: with self-serve billing on, the billing state drives the banner.
  const billingNotice = await billingWorkspaceNotice(actor.tenantId);
  const trialNotice = billingNotice.handled
    ? billingNotice.notice
    : trialWorkspaceNotice({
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
  
  const workspace = await loadWorkspaceAccess(actor);

  const label = `${userWithStations.firstName ?? ""} ${userWithStations.lastName ?? ""}`.trim() || userWithStations.email;
  return (
    <DashboardLayoutShell
      title={finalTitle}
      logoUrl={finalLogoUrl}
      navItems={workspace.lenses.find((l) => l.id === "station")?.items ?? []}
      workspace={{
        lenses: workspace.lenses,
        defaultLens: "station",
        scope: {
          active: formatScope(scope),
          stations: mappedStations,
          orgs: actor.organizationId ? [] : internalOrganizations.map((o) => ({ id: o.id, name: o.name })),
        },
      }}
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
      headerActions={<WhatsNew />}
    >
      <UnauthorizedToast />
      <TenantAccentStyle colour={settings.primaryColor} />
      <PlanLimitDialog canManageBilling={actor.isOwner && selfServeBillingEnabled()} />
      <AnnouncementBanners />
      <LegalAcceptanceBanner />
      {children}
    </DashboardLayoutShell>
  );
}

