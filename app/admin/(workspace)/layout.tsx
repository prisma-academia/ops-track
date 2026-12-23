import { redirect } from "next/navigation";
import { DashboardLayoutShell } from "@/components/dashboard-layout-shell";
import { AnnouncementBanners } from "@/components/tenant/announcement-banners";
import { LegalAcceptanceBanner } from "@/components/tenant/legal-acceptance-banner";
import { WhatsNew } from "@/components/tenant/whats-new";
import { UnauthorizedToast } from "@/components/unauthorized-toast";
import { PlanLimitDialog } from "@/components/billing/plan-limit-dialog";
import { TenantAccentStyle } from "@/components/tenant/tenant-accent";
import { requireTenantPage } from "@/lib/auth/page-guards";
import { prisma } from "@/lib/db/client";
import { parseTenantSettings } from "@/lib/tenant/settings";
import { trialWorkspaceNotice } from "@/lib/tenant/workspace-state";
import { billingWorkspaceNotice } from "@/lib/billing/notice";
import { selfServeBillingEnabled } from "@/lib/billing/access";
import { publicUrlForKey, s3Configured } from "@/lib/storage/s3";
import { loadWorkspaceAccess } from "@/lib/workspace/nav-server";
import { requestedScope } from "@/lib/workspace/scope-server";
import { formatScope, validateScope } from "@/lib/workspace/scope";

function assetUrl(key: string | null | undefined): string | null {
  if (!key) return null;
  if (key.startsWith("http")) return key;
  return s3Configured() ? publicUrlForKey(key) : null;
}

/**
 * UX-003: shell for the shared Workspace pages (`/admin/workspace/*`:
 * settings today). Unlike the (fleet) and (station) groups it needs no
 * module, so every tenant reaches it, station-only ones included.
 */
export default async function WorkspaceLayout({ children }: { children: React.ReactNode }) {
  const actor = await requireTenantPage();

  const [user, tenant, internalOrgs, workspace] = await Promise.all([
    prisma.tenantUser.findUnique({
      where: { id: actor.userId },
      select: {
        email: true,
        firstName: true,
        lastName: true,
        stations: {
          select: { id: true, name: true, code: true, organizationId: true, organization: { select: { name: true } } },
          orderBy: { name: "asc" },
        },
      },
    }),
    prisma.tenant.findUnique({
      where: { id: actor.tenantId },
      select: {
        name: true,
        slug: true,
        status: true,
        settingsJson: true,
        companyEmail: true,
        companyPhone: true,
        addressLine1: true,
        addressLine2: true,
        city: true,
        region: true,
        trialEndsAt: true,
        subscriptions: { where: { status: "ACTIVE", endDate: { gt: new Date() } }, select: { id: true }, take: 1 },
      },
    }),
    prisma.organization.findMany({
      where: { tenantId: actor.tenantId, type: "INTERNAL" },
      select: { id: true, name: true, slug: true, logoKey: true },
      orderBy: { name: "asc" },
    }),
    loadWorkspaceAccess(actor),
  ]);
  if (!user) redirect("/admin/auth/login");
  if (!tenant || tenant.status !== "ACTIVE") redirect("/maintenance");

  const hasAssignedStations = user.stations.length > 0;
  const stations = hasAssignedStations
    ? user.stations
    : await prisma.station.findMany({
        where: { tenantId: actor.tenantId, ...(actor.organizationId ? { organizationId: actor.organizationId } : {}) },
        select: { id: true, name: true, code: true, organizationId: true, organization: { select: { name: true } } },
        orderBy: { name: "asc" },
      });
  const scope = validateScope(await requestedScope(), {
    stations,
    orgs: internalOrgs,
    lockedOrgId: actor.organizationId,
    hasAssignedStations,
  });

  const settings = parseTenantSettings(tenant.settingsJson);
  const logoUrl = assetUrl(settings.logoKey);
  const billingNotice = await billingWorkspaceNotice(actor.tenantId);
  const trialNotice = billingNotice.handled
    ? billingNotice.notice
    : trialWorkspaceNotice({ trialEndsAt: tenant.trialEndsAt, hasActiveSubscription: tenant.subscriptions.length > 0 });

  const label = `${user.firstName ?? ""} ${user.lastName ?? ""}`.trim() || user.email;
  const defaultLens = workspace.hasFleet ? "fleet" : "station";

  return (
    <DashboardLayoutShell
      title={tenant.name ?? "Tenant"}
      logoUrl={logoUrl}
      navItems={workspace.lenses.find((l) => l.id === "workspace")?.items ?? []}
      workspace={{
        lenses: workspace.lenses,
        defaultLens: "workspace",
        scope: {
          active: formatScope(scope),
          stations: stations.map((s) => ({ id: s.id, name: s.name, organization: { name: s.organization?.name ?? null } })),
          orgs: actor.organizationId ? [] : internalOrgs.map((o) => ({ id: o.id, name: o.name })),
        },
      }}
      user={{ name: label, email: user.email }}
      roleLabel="Workspace"
      logoutEndpoint="/api/auth/logout"
      logoutRedirect="/admin/auth/login"
      logoutContext="tenant-admin"
      stations={stations.map((s) => ({ id: s.id, name: s.name, code: s.code }))}
      internalOrganizations={internalOrgs.map((o) => ({ id: o.id, name: o.name, slug: o.slug ?? null, logoUrl: assetUrl(o.logoKey) }))}
      enabledModules={workspace.enabledFeatures as string[]}
      tenant={{
        name: tenant.name,
        slug: tenant.slug,
        logoUrl,
        email: tenant.companyEmail,
        phone: tenant.companyPhone,
        address: [tenant.addressLine1, tenant.addressLine2, tenant.city, tenant.region].filter(Boolean).join(", ") || null,
      }}
      profileHref={defaultLens === "fleet" ? "/admin/fleet/profile" : "/admin/station/profile"}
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
