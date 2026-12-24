import { redirect } from "next/navigation";
import { AnnouncementBanners } from "@/components/tenant/announcement-banners";
import { LegalAcceptanceBanner } from "@/components/tenant/legal-acceptance-banner";
import { WhatsNew } from "@/components/tenant/whats-new";
import { prisma } from "@/lib/db/client";
import { requireTenantPage } from "@/lib/auth/page-guards";
import { parseTenantSettings } from "@/lib/tenant/settings";
import { trialWorkspaceNotice } from "@/lib/tenant/workspace-state";
import { billingWorkspaceNotice } from "@/lib/billing/notice";
import { selfServeBillingEnabled } from "@/lib/billing/access";
import { DashboardLayoutShell } from "@/components/dashboard-layout-shell";
import { loadWorkspaceAccess } from "@/lib/workspace/nav-server";
import { requestedScope } from "@/lib/workspace/scope-server";
import { formatScope, validateScope } from "@/lib/workspace/scope";
import { publicUrlForKey, s3Configured } from "@/lib/storage/s3";
import { UnauthorizedToast } from "@/components/unauthorized-toast";
import { PlanLimitDialog } from "@/components/billing/plan-limit-dialog";
import { TenantAccentStyle } from "@/components/tenant/tenant-accent";

// UX-003: the navigation lives in one catalogue for every lens (lib/workspace/nav.ts).

export default async function FleetDashboardLayout({ children }: { children: React.ReactNode }) {
  const actor = await requireTenantPage(undefined, "FLEET");

  const user = await prisma.tenantUser.findUnique({
    where: { id: actor.userId },
    select: { email: true, firstName: true, lastName: true },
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
  // BIL-012: with self-serve billing on, the billing state drives the banner.
  const billingNotice = await billingWorkspaceNotice(actor.tenantId);
  const trialNotice = billingNotice.handled
    ? billingNotice.notice
    : trialWorkspaceNotice({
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
          organizationId: true,
          organization: { select: { name: true, slug: true, logoKey: true, type: true } },
        },
        orderBy: { name: "asc" },
      },
    },
  });

  let allowedStations = userWithStations?.stations || [];
  const hasAssignedStations = allowedStations.length > 0;
  if (allowedStations.length === 0) {
    allowedStations = await prisma.station.findMany({
      where: { tenantId: actor.tenantId },
      select: {
        id: true,
        name: true,
        code: true,
        organizationId: true,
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
  
  // UX-003: lenses from the shared catalogue (fleet items check fleet grants only),
  // and the scope chip's choice checked against what this person may see.
  const workspace = await loadWorkspaceAccess(actor);
  const scope = validateScope(await requestedScope(), {
    stations: allowedStations,
    orgs: allInternalOrgs,
    lockedOrgId: actor.organizationId,
    hasAssignedStations,
  });

  const label = `${user.firstName ?? ""} ${user.lastName ?? ""}`.trim() || user.email;
  return (
    <DashboardLayoutShell
      title={tenant.name ?? "Tenant"}
      logoUrl={logoUrl}
      navItems={workspace.lenses.find((l) => l.id === "fleet")?.items ?? []}
      workspace={{
        lenses: workspace.lenses,
        defaultLens: "fleet",
        scope: {
          active: formatScope(scope),
          stations: mappedStations,
          orgs: actor.organizationId ? [] : internalOrganizations.map((o) => ({ id: o.id, name: o.name })),
        },
      }}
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
        ...(tenant.modules?.map((m) => m.module.toLowerCase()) || [])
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
      profileHref="/admin/fleet/profile"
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
