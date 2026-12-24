import { redirect } from "next/navigation";
import { prisma } from "@/lib/db/client";
import { requirePlatformPage } from "@/lib/auth/page-guards";
import { DashboardLayoutShell } from "@/components/dashboard-layout-shell";
import { PERMISSIONS, hasPermission } from "@/lib/auth/permissions";
import { UnauthorizedToast } from "@/components/unauthorized-toast";
import { StepUpDialog } from "@/components/auth/step-up-dialog";
import { COMPANY_NAME, COMPANY_LOGO } from "@/lib/branding";
import { staffRoleLabel } from "@/lib/auth/staff-roles";
import { ConsolePalette } from "./_components/console-palette";

const NAV = [
  { href: "/dashboard", title: "Dashboard", icon: "DashboardSquare01Icon", permission: null },
  { href: "/tenants", title: "Tenants", icon: "Building02Icon", permission: PERMISSIONS.PLATFORM_TENANTS_READ.key },
  // PLAT-001: health and usage across workspaces.
  { href: "/tenant-health", title: "Tenant health", icon: "Activity02Icon", permission: PERMISSIONS.PLATFORM_TENANTS_READ.key },
  { href: "/reserved-slugs", title: "Reserved addresses", icon: "Shield01Icon", permission: PERMISSIONS.PLATFORM_TENANTS_READ.key },
  { href: "/approvals", title: "Approvals", icon: "ShieldCheckIcon", permission: PERMISSIONS.PLATFORM_TENANTS_READ.key },
  { href: "/support", title: "Support desk", icon: "Ticket01Icon", permission: PERMISSIONS.PLATFORM_TENANTS_READ.key },
  { href: "/demo-requests", title: "Demo Requests", icon: "InboxIcon", permission: PERMISSIONS.PLATFORM_TENANTS_READ.key },
  { href: "/subscriptions", title: "Subscription", icon: "Invoice01Icon", permission: PERMISSIONS.PLATFORM_TENANTS_WRITE.key },
  { href: "/billing", title: "Billing", icon: "CreditCardIcon", permission: PERMISSIONS.PLATFORM_BILLING_READ.key },
  { href: "/announcements", title: "Announcements", icon: "Notification01Icon", permission: PERMISSIONS.PLATFORM_TENANTS_READ.key },
  { href: "/templates", title: "Message templates", icon: "FileTextIcon", permission: PERMISSIONS.PLATFORM_TENANTS_READ.key },
  { href: "/broadcasts", title: "Broadcasts", icon: "InboxIcon", permission: PERMISSIONS.PLATFORM_TENANTS_READ.key },
  { href: "/users", title: "Users", icon: "UserGroupIcon", permission: PERMISSIONS.PLATFORM_USERS_READ.key },
  { href: "/role-templates", title: "Roles", icon: "Shield01Icon", permission: PERMISSIONS.PLATFORM_ROLES_READ.key },
  { href: "/activity", title: "Audit Logs", icon: "Activity01Icon", permission: PERMISSIONS.PLATFORM_ACTIVITY_READ.key },
  { href: "/security-audit", title: "Security & Audit", icon: "Shield01Icon", permission: PERMISSIONS.PLATFORM_ACTIVITY_READ.key },
  { href: "/health", title: "System Health", icon: "Activity02Icon", permission: PERMISSIONS.PLATFORM_ACTIVITY_READ.key },
  { href: "/integrity", title: "Data Integrity", icon: "ShieldCheckIcon", permission: PERMISSIONS.PLATFORM_ACTIVITY_READ.key },
  { href: "/ai-ops", title: "AI ops", icon: "AnalyticsUpIcon", permission: PERMISSIONS.PLATFORM_ACTIVITY_READ.key },
  { href: "/operations", title: "Operations", icon: "DistributionIcon", permission: PERMISSIONS.PLATFORM_ACTIVITY_READ.key },
  // ARCH-014: outbound webhooks for platform events.
  { href: "/webhooks", title: "Outbound webhooks", icon: "DistributionIcon", permission: PERMISSIONS.PLATFORM_ACTIVITY_READ.key },
  { href: "/backups", title: "Backups", icon: "ShieldCheckIcon", permission: PERMISSIONS.PLATFORM_ACTIVITY_READ.key },
  { href: "/security",title: "My Security", icon: "ShieldCheckIcon", permission: null },
  { href: "/settings", title: "Settings", icon: "Settings01Icon", permission: PERMISSIONS.PLATFORM_SETTINGS_WRITE.key },
];

export default async function PlatformDashboardLayout({ children }: { children: React.ReactNode }) {
  const actor = await requirePlatformPage();

  const user = await prisma.platformUser.findUnique({
    where: { id: actor.userId },
    select: { email: true, firstName: true, lastName: true, staffRole: true, isSuperAdmin: true },
  });
  if (!user) redirect("/auth/login");

  const pendingDemos = await prisma.demoRequest.count({ where: { status: "PENDING" } });

  const label = `${user.firstName ?? ""} ${user.lastName ?? ""}`.trim() || user.email;

  const filteredNav = NAV.filter(n => !n.permission || hasPermission(actor, n.permission));

  return (
    <DashboardLayoutShell
      title={COMPANY_NAME}
      logoUrl={COMPANY_LOGO.icon}
      navItems={filteredNav}
      user={{ name: label, email: user.email }}
      roleLabel={staffRoleLabel(user.staffRole, user.isSuperAdmin)}
      logoutEndpoint="/api/auth/logout"
      logoutRedirect="/auth/login"
      logoutContext="platform"
    >
      <UnauthorizedToast />
      <StepUpDialog />
      {/* CON-003 / CON-004: ⌘K search across pages, workspaces, invoices and tickets. */}
      <ConsolePalette navItems={filteredNav.map((n) => ({ href: n.href, title: n.title }))} />
      {children}
    </DashboardLayoutShell>
  );
}

