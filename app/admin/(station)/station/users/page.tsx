import { PlanLimitNotice } from "@/components/billing/plan-limit-notice";
import { prisma } from "@/lib/db/client";
import { requireTenantPage } from "@/lib/auth/page-guards";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { DataTableToolbar } from "@/components/data-table-toolbar";
import { TenantUsersTable } from "@/app/admin/(fleet)/users/table";
import { resolveActiveOrgId } from "@/lib/auth/org-scope";
import { resolveUserRole } from "@/lib/auth/role-resolver";
import { RoleDriftNotice, roleDriftCount } from "@/app/admin/(workspace)/workspace/role-drift/drift-notice";

export default async function StationUsersPage() {
  const actor = await requireTenantPage(PERMISSIONS.TENANT_STATION_USERS_READ.key, "STATION");
  const orgId = actor.organizationId ?? (await resolveActiveOrgId(actor));
  const take = 25;
  const skip = 0;
  const where = {
    tenantId: actor.tenantId,
    activeModules: { has: "STATION" as const },
    ...(orgId
      ? {
          OR: [
            { organizationId: orgId },
            { stations: { some: { organizationId: orgId } } },
            { isOwner: true },
            { ownedOrganizations: { some: { id: orgId } } },
          ],
        }
      : {}),
  };

  const [totalCount, users, roleTemplates, drifted] = await Promise.all([
    prisma.tenantUser.count({ where }),
    prisma.tenantUser.findMany({
      where,
      orderBy: { createdAt: "asc" },
      take,
      skip,
      select: {
        id: true,
        email: true,
        firstName: true,
        lastName: true,
        isOwner: true,
        status: true,
        lastLoginAt: true,
        stationPermissions: true,
        fleetPermissions: true,
      },
    }),
    prisma.roleTemplate.findMany({
      where: {
        scope: "TENANT",
        tenantId: actor.tenantId,
        module: "STATION",
        OR: [
          ...(orgId ? [{ organizationId: orgId }] : []),
          { organizationId: null },
        ],
      },
      select: { name: true, permissions: true, module: true },
    }),
    roleDriftCount(actor, "STATION"),
  ]);

  const rows = users.map((u) => ({
    id: u.id,
    email: u.email,
    firstName: u.firstName,
    lastName: u.lastName,
    isOwner: u.isOwner,
    status: u.status,
    lastLoginAt: u.lastLoginAt?.toISOString() ?? null,
    role: resolveUserRole(u, roleTemplates, "STATION"),
  }));

  const totalPages = Math.ceil(totalCount / take);
  const initialMeta = {
    page: 1,
    pageSize: take,
    totalCount,
    totalPages,
    hasNextPage: 1 < totalPages,
    hasPreviousPage: false,
  };

  return (
    <div>
      <DataTableToolbar title="Users" createHref="/admin/station/users/new" createLabel="Invite user" />
      <PlanLimitNotice tenantId={actor.tenantId} limit="users" isOwner={actor.isOwner} className="mb-4" />
      <RoleDriftNotice drifted={drifted} module="STATION" className="mb-4" />
      <TenantUsersTable
        initialData={rows}
        initialMeta={initialMeta}
        moduleContext="STATION"
        detailBase="/admin/station/users"
      />
    </div>
  );
}
