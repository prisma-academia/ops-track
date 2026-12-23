import { DashboardLayoutShell } from "@/components/dashboard-layout-shell";
import { AnnouncementBanners } from "@/components/tenant/announcement-banners";
import { WhatsNew } from "@/components/tenant/whats-new";
import { UnauthorizedToast } from "@/components/unauthorized-toast";
import { PlanLimitDialog } from "@/components/billing/plan-limit-dialog";
import { requireTenantPage } from "@/lib/auth/page-guards";
import { PERMISSIONS, hasPermission } from "@/lib/auth/permissions";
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
import { aiGloballyEnabled } from "@/lib/ai/gateway";
import { getTranslations } from "next-intl/server";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";

interface NavItemConfig {
  href?: string;
  key: string;
  title: string;
  module: ModuleKey | null;
  icon?: string;
  permission: string | null;
  children?: { href: string; key: string; title: string; module: ModuleKey | null; permission: string | null; icon?: string }[];
}

// `module: null` = always shown (Overview, Settings).
const NAV: NavItemConfig[] = [
  { href: "/admin/station", key: "overview", title: "Overview", module: null, icon: "DashboardSquare01Icon", permission: null },
  { href: "/admin/station/today", key: "today", title: "Today", module: null, icon: "InboxIcon", permission: null },
  // {
  //   key: "analytics",
  //   title: "Analytics",
  //   module: null,
  //   icon: "IconFileText",
  //   permission: null,
  //   children: [
  //     { href: "/admin/station/commercial", key: "commercial", title: "Commercial", module: null, icon: "IconReportAnalytics", permission: null },
  //     { href: "/admin/station/inventory", key: "inventory", title: "Inventory", module: null, icon: "IconTruck", permission: null },
  //     { href: "/admin/station/operations", key: "operations", title: "Operations", module: null, icon: "IconTruck", permission: null },
  //   ],
  // },
  { href: "/admin/station/stations", key: "stations", title: "Stations", module: "stations" as ModuleKey, icon: "FuelStationIcon", permission: PERMISSIONS.TENANT_STATIONS_READ.key },
  { href: "/admin/station/waybills", key: "waybills", title: "Waybills", module: "operations" as ModuleKey, icon: "TruckDeliveryIcon", permission: PERMISSIONS.TENANT_WAYBILLS_READ.key },
  { href: "/admin/station/expenses", key: "expenses", title: "Expenses", module: "operations" as ModuleKey, icon: "ReceiptDollarIcon", permission: PERMISSIONS.TENANT_EXPENSES_READ.key },
  { href: "/admin/station/prices", key: "prices", title: "Price Control", module: "operations" as ModuleKey, icon: "AnalyticsUpIcon", permission: PERMISSIONS.TENANT_PRICES_READ.key },
  {
    key: "reports",
    title: "Reports",
    module: "operations" as ModuleKey,
    icon: "FileTextIcon",
    permission: null,
    children: [
      { href: "/admin/station/sales-reports", key: "salesReports", title: "Daily Sales Submission", module: "operations" as ModuleKey, icon: "Invoice01Icon", permission: PERMISSIONS.TENANT_SALES_REPORTS_READ.key },
      { href: "/admin/station/opening-balances", key: "openingBalances", title: "Opening balances", module: "operations" as ModuleKey, icon: "Analytics01Icon", permission: PERMISSIONS.TENANT_PROFIT_REPORTS_READ.key },
      { href: "/admin/station/profit-and-loss", key: "profitAndLoss", title: "Profit & Loss", module: "operations" as ModuleKey, icon: "Analytics01Icon", permission: PERMISSIONS.TENANT_PROFIT_REPORTS_READ.key },
      { href: "/admin/station/sales-pnl", key: "salesPnl", title: "Daily Sales Profit Report", module: "operations" as ModuleKey, icon: "Analytics01Icon", permission: PERMISSIONS.TENANT_SALES_REPORTS_READ.key },
      { href: "/admin/station/delivery-pnl", key: "deliveryPnl", title: "Waybill Profit Report", module: "operations" as ModuleKey, icon: "TruckDeliveryIcon", permission: PERMISSIONS.TENANT_STOCK_REPORTS_READ.key },
    ],
  },
  {
    key: "monitoring",
    title: "Monitoring",
    module: "operations" as ModuleKey,
    icon: "Activity01Icon",
    permission: null,
    children: [
      { href: "/admin/station/command", key: "commandCenter", title: "Command Center", module: "operations" as ModuleKey, icon: "Activity01Icon", permission: PERMISSIONS.TENANT_STATION_DAY_APPROVE.key },
      { href: "/admin/station/day-review", key: "dayReview", title: "Day Review", module: "operations" as ModuleKey, icon: "InboxIcon", permission: PERMISSIONS.TENANT_STATION_DAY_APPROVE.key },
      { href: "/admin/station/month-end", key: "monthEnd", title: "Month-end Close", module: "operations" as ModuleKey, icon: "Calculator01Icon", permission: PERMISSIONS.TENANT_STATION_DAY_APPROVE.key },
      { href: "/admin/station/dippings", key: "dippings", title: "Dippings", module: "operations" as ModuleKey, icon: "Activity02Icon", permission: PERMISSIONS.TENANT_DIPPINGS_READ.key },
      { href: "/admin/station/stock-movements", key: "stockMovements", title: "Stock Movements", module: "operations" as ModuleKey, icon: "TableIcon", permission: PERMISSIONS.TENANT_STATIONS_READ.key },
      { href: "/admin/station/activity", key: "activity", title: "Activity", module: "operations" as ModuleKey, icon: "Activity01Icon", permission: PERMISSIONS.TENANT_STATIONS_READ.key },
    ],
  },
  { href: "/admin/station/bank-accounts", key: "bankAccounts", title: "Bank Accounts", module: "operations" as ModuleKey, icon: "BankIcon", permission: PERMISSIONS.TENANT_BANK_ACCOUNTS_READ.key },
  {
    key: "alertsAndNotifications",
    title: "Alert & Notification",
    module: "operations" as ModuleKey,
    icon: "Notification01Icon",
    permission: null,
    children: [
      { href: "/admin/station/notifications", key: "notifications", title: "Notifications", module: "operations" as ModuleKey, icon: "Notification01Icon", permission: PERMISSIONS.TENANT_NOTIFICATIONS_READ.key },
      { href: "/admin/station/exceptions", key: "exceptions", title: "Exceptions", module: "operations" as ModuleKey, icon: "Ticket01Icon", permission: PERMISSIONS.TENANT_TICKETS_READ.key },
      { href: "/admin/station/tickets", key: "tickets", title: "Tickets", module: "operations" as ModuleKey, icon: "Ticket01Icon", permission: PERMISSIONS.TENANT_WAYBILLS_READ.key },
      // TENANT_TICKETS_READ is preferred; owners always see this. Existing roles keep waybills access via page fallback.
    ],
  },
  {
    key: "management",
    title: "Management",
    module: null,
    icon: "UserGroupIcon",
    permission: null,
    children: [
      { href: "/admin/station/users", key: "users", title: "Users", module: "users" as ModuleKey, icon: "UserAccountIcon", permission: PERMISSIONS.TENANT_STATION_USERS_READ.key },
      { href: "/admin/station/role-templates", key: "roles", title: "Roles & Permissions", module: "roles" as ModuleKey, icon: "Shield01Icon", permission: PERMISSIONS.TENANT_STATION_ROLES_READ.key },
      { href: "/admin/station/clients", key: "clients", title: "Clients", module: "operations" as ModuleKey, icon: "UserGroup02Icon", permission: PERMISSIONS.TENANT_CLIENTS_READ.key },
      { href: "/admin/station/clients/invoices", key: "clientInvoices", title: "Client Invoices", module: "operations" as ModuleKey, icon: "Invoice01Icon", permission: PERMISSIONS.TENANT_CLIENTS_READ.key },
    ],
  },
  // { href: "/admin/station/table-demo", key: "tableDemo", title: "Table Demo", module: null, icon: "IconTable", permission: null },
];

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

  const nav = NAV.filter(
    (n) => (n.module === null || enabled.includes(n.module)) && (!n.permission || hasPermission(actor, n.permission as any))
  ).map(mapNavItem).filter((n) => !n.children || n.children.length > 0);
  // SS-006: owners reach Billing from the nav once self-serve billing is on.
  if (actor.isOwner && selfServeBillingEnabled()) nav.push({ href: "/admin/billing", title: "Billing", icon: "CreditCardIcon" });
  // AI-002: owners manage AI (off by default) once the platform turns it on.
  if (actor.isOwner && aiGloballyEnabled()) nav.push({ href: "/admin/ai", title: "AI assistant", icon: "AnalyticsUpIcon" });

  const label = `${userWithStations.firstName ?? ""} ${userWithStations.lastName ?? ""}`.trim() || userWithStations.email;
  return (
    <DashboardLayoutShell
      title={finalTitle}
      logoUrl={finalLogoUrl}
      navItems={nav}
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
      <PlanLimitDialog canManageBilling={actor.isOwner && selfServeBillingEnabled()} />
      <AnnouncementBanners />
      {children}
    </DashboardLayoutShell>
  );
}

