import { prisma } from "@/lib/db/client";
import { requireTenantPage } from "@/lib/auth/page-guards";
import { PERMISSIONS, hasPermission } from "@/lib/auth/permissions";
import { PageHeader } from "@/components/shell";
import { KiosksView } from "./kiosks-view";

/** ID-004 (US-2.3): shared station phones, the PINs on them and who is signed in now. */
export default async function StationKiosksPage() {
  const actor = await requireTenantPage(PERMISSIONS.TENANT_STATION_USERS_READ.key, "STATION");
  const stations = await prisma.station.findMany({ where: { tenantId: actor.tenantId }, select: { id: true, name: true }, orderBy: { name: "asc" } });
  return (
    <div className="space-y-6">
      <PageHeader title="Station kiosks" backHref="/admin/station/users" />
      <KiosksView stations={stations} canWrite={hasPermission(actor, PERMISSIONS.TENANT_STATION_USERS_WRITE.key)} />
    </div>
  );
}
