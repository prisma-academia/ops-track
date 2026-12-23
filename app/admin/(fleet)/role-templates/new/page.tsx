import { PageHeader } from "@/components/shell";
import { ALL_FLEET_PERMISSION_KEYS, PERMISSIONS } from "@/lib/auth/permissions";
import { requireTenantPage } from "@/lib/auth/page-guards";
import { RoleEditor } from "@/app/(platform)/(dashboard)/role-templates/editor";

export default async function NewFleetRolePage() {
  await requireTenantPage(PERMISSIONS.TENANT_ROLES_WRITE.key, "FLEET");
  return (
    <div className="space-y-6">
      <PageHeader title="New Fleet Role Template" backHref="/admin/fleet/role-templates" />
      <RoleEditor permissions={ALL_FLEET_PERMISSION_KEYS} scope="tenant" moduleContext="FLEET" />
    </div>
  );
}
