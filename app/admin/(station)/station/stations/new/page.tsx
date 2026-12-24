import { prisma } from "@/lib/db/client";
import { requireTenantPage } from "@/lib/auth/page-guards";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { CreateStationForm } from "./create-form"; 
import { fleetOrganizationRowFilter } from "@/lib/auth/org-scope";
import { requestedScopeId } from "@/lib/workspace/scope-server";
import { PlanLimitNotice } from "@/components/billing/plan-limit-notice";

export default async function NewStationPage() {
  const actor = await requireTenantPage(PERMISSIONS.TENANT_STATIONS_WRITE.key);

  const users = await prisma.tenantUser.findMany({
    where: {
      tenantId: actor.tenantId,
      status: "ACTIVE",
      activeModules: { has: "STATION" as const },
    },
    select: {
      id: true,
      email: true,
      firstName: true,
      lastName: true,
      phone: true,
    },
    orderBy: { email: "asc" },
  });

  const organizations = await prisma.organization.findMany({
    where: {
      tenantId: actor.tenantId,
      ...fleetOrganizationRowFilter(actor),
    },
    select: { id: true, name: true, type: true },
    orderBy: { name: "asc" }
  });

  // UX-003: the scope chip's station or organisation (looked up tenant-scoped below).
  const activeStationId = await requestedScopeId();

  let defaultOrgId = actor.organizationId || undefined;

  if (!defaultOrgId && activeStationId && activeStationId !== "all") {
    const station = await prisma.station.findUnique({
      where: { id: activeStationId },
      select: { organizationId: true }
    });
    if (station?.organizationId) {
      defaultOrgId = station.organizationId;
    } else {
      const org = await prisma.organization.findUnique({
        where: { id: activeStationId },
        select: { id: true }
      });
      if (org?.id) {
        defaultOrgId = org.id;
      }
    }
  }

  if (!defaultOrgId) {
    const internalOrg = await prisma.organization.findFirst({
      where: { tenantId: actor.tenantId, type: "INTERNAL" },
      select: { id: true }
    }) || organizations[0];
    defaultOrgId = internalOrg?.id;
  }

  return (
    <div className="space-y-6">
      <PlanLimitNotice tenantId={actor.tenantId} limit="stations" isOwner={actor.isOwner} />
      <CreateStationForm
        users={users} 
        organizations={organizations} 
        defaultOrgId={defaultOrgId}
      />
    </div>
  );
}
