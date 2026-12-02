import { notFound } from "next/navigation";
import { prisma } from "@/lib/db/client";
import { requireTenantPage } from "@/lib/auth/page-guards";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { EditStationForm } from "./edit-form";

export const metadata = { title: "Edit Station" };

export default async function EditStationPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const actor = await requireTenantPage(PERMISSIONS.TENANT_STATIONS_WRITE.key);

  const station = await prisma.station.findFirst({
    where: { id, tenantId: actor.tenantId },
    select: {
      id: true,
      code: true,
      name: true,
      state: true,
      lga: true,
      ward: true,
      location: true,
      latitude: true,
      longitude: true,
      altitude: true,
      imageUrl: true,
      staff: { select: { id: true } },
    },
  });

  if (!station) notFound();

  const users = await prisma.tenantUser.findMany({
    where: {
      tenantId: actor.tenantId,
      status: "ACTIVE",
      OR: [
        { activeModules: { has: "STATION" as const } },
        ...(station.staff.length > 0 ? [{ id: { in: station.staff.map((member) => member.id) } }] : []),
      ],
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

  const serialized = JSON.parse(JSON.stringify(station));

  return (
    <div className="space-y-6">
      <EditStationForm
        station={{
          ...serialized,
          latitude: serialized.latitude != null ? Number(serialized.latitude) : null,
          longitude: serialized.longitude != null ? Number(serialized.longitude) : null,
          altitude: serialized.altitude != null ? Number(serialized.altitude) : null,
          staffIds: serialized.staff.map((member: { id: string }) => member.id),
        }}
        users={users}
      />
    </div>
  );
}
