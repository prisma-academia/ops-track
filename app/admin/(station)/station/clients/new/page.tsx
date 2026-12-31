import { requireTenantPage } from "@/lib/auth/page-guards";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { prisma } from "@/lib/db/client";
import { CreateClientForm } from "../create-form";

export default async function NewClientPage() {
  const actor = await requireTenantPage(PERMISSIONS.TENANT_CLIENTS_WRITE.key);

  const stations = await prisma.station.findMany({
    where: { tenantId: actor.tenantId },
    select: {
      id: true,
      name: true,
      code: true,
      location: true,
      state: true,
    },
    orderBy: { name: "asc" },
  });

  return (
    <div className="space-y-6">
      <CreateClientForm stations={stations} />
    </div>
  );
}
