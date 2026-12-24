import { requireTenantPage } from "@/lib/auth/page-guards";
import { PERMISSIONS, hasPermission } from "@/lib/auth/permissions";
import { prisma } from "@/lib/db/client";
import { PageHeader } from "@/components/shell";
import { ClientDispenseTerminal } from "./dispense-terminal";

export default async function ClientDispensePage() {
  const actor = await requireTenantPage(PERMISSIONS.TENANT_STATIONS_WRITE.key);

  const stations = await prisma.station.findMany({
    where: { tenantId: actor.tenantId },
    select: {
      id: true,
      name: true,
      code: true,
      location: true,
      state: true,
      priceControls: {
        orderBy: { effectiveFrom: "desc" },
        take: 5,
        select: {
          productType: true,
          pricePerLiter: true,
        },
      },
    },
    orderBy: { name: "asc" },
  });

  const serializedStations = stations.map((s) => ({
    id: s.id,
    name: s.name,
    code: s.code,
    location: s.location,
    state: s.state,
    prices: s.priceControls.map((p) => ({
      productType: p.productType,
      price: Number(p.pricePerLiter),
    })),
  }));

  return (
    <div className="w-full space-y-4">
      <PageHeader
        title="Corporate Client Fuel Dispensing Terminal"
        backHref="/admin/station/clients"
      />
      {/* COM-002: only supervisors who manage client accounts can void a fill. */}
      <ClientDispenseTerminal stations={serializedStations} canVoid={hasPermission(actor, PERMISSIONS.TENANT_CLIENTS_WRITE.key)} userId={actor.userId} />
    </div>
  );
}
