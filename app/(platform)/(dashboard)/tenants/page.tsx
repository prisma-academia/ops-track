import { prisma } from "@/lib/db/client";
import { requirePlatformPage } from "@/lib/auth/page-guards";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { parseTenantSettings } from "@/lib/tenant/settings";
import { resolveLogoUrl } from "@/lib/email/branding";
import { loadTenantHealthTable } from "@/lib/platform/tenant-health";
import { TenantsTable } from "./table";
import { DataTableToolbar } from "@/components/data-table-toolbar";

export default async function TenantsPage() {
  await requirePlatformPage(PERMISSIONS.PLATFORM_TENANTS_READ.key);
  const tenants = await prisma.tenant.findMany({
    orderBy: { createdAt: "desc" },
    take: 200,
    select: {
      id: true,
      name: true,
      status: true,
      companyEmail: true,
      createdAt: true,
      settingsJson: true,
      trialDays: true,
      trialStartedAt: true,
      trialEndsAt: true,
      users: {
        where: { isOwner: true },
        take: 1,
        select: { firstName: true, lastName: true, email: true },
      },
      subscriptions: {
        where: { status: "ACTIVE" },
        take: 1,
        select: { id: true, endDate: true },
      },
    },
  });
  // CON-003: health score per workspace (active and suspended ones; same figures as Tenant health).
  const health = new Map((await loadTenantHealthTable()).map((h) => [h.id, h.health]));
  const rows = tenants.map((t) => {
    const owner = t.users[0];
    const ownerName = owner
      ? `${owner.firstName ?? ""} ${owner.lastName ?? ""}`.trim() || owner.email
      : null;
    const activeSub = t.subscriptions[0] ?? null;
    const settings = parseTenantSettings(t.settingsJson);
    return {
      id: t.id,
      name: t.name,
      status: t.status,
      companyEmail: t.companyEmail,
      createdAt: t.createdAt.toISOString(),
      logoUrl: resolveLogoUrl(settings.logoKey),
      ownerName,
      trialEndsAt: t.trialEndsAt?.toISOString() ?? null,
      hasActiveSub: !!activeSub,
      subEndsAt: activeSub?.endDate.toISOString() ?? null,
      healthScore: health.get(t.id)?.score ?? null,
      healthGrade: health.get(t.id)?.grade ?? null,
      healthSignals: health.get(t.id)?.signals ?? [],
    };
  });
  return (
    <div>
      <DataTableToolbar
        title="Tenants"
        description="Workspaces on the platform"
        createHref="/tenants/new"
        createLabel="New tenant"
      />
      <TenantsTable data={rows} />
    </div>
  );
}
