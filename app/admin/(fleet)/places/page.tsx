import { prisma } from "@/lib/db/client";
import { requireTenantPage } from "@/lib/auth/page-guards";
import { hasPermission, PERMISSIONS } from "@/lib/auth/permissions";
import { PageHeader } from "@/components/shell";
import { PlacesManager, type LaneRow, type PlaceRow } from "./places-manager";

export const metadata = { title: "Places & lanes" };

/** DM-007: places (depots, stations, customer sites), lanes between them, rate cards, and the review of free-text places on older trips. */
export default async function PlacesPage() {
  const actor = await requireTenantPage(PERMISSIONS.TENANT_FLEET_READ.key, "FLEET");
  const canEdit = actor.isOwner || hasPermission(actor, PERMISSIONS.TENANT_FLEET_SETTINGS_WRITE.key);
  const today = new Date();
  const [locations, lanes, transporters, unlinked] = await Promise.all([
    prisma.location.findMany({
      where: { tenantId: actor.tenantId },
      orderBy: { name: "asc" },
      take: 1000,
      select: { id: true, kind: true, name: true, aliases: true, state: true, active: true, _count: { select: { tripsFrom: true, tripsTo: true } } },
    }),
    prisma.lane.findMany({
      where: { tenantId: actor.tenantId },
      orderBy: { createdAt: "asc" },
      take: 1000,
      include: {
        origin: { select: { name: true } },
        destination: { select: { name: true } },
        rateCards: { where: { OR: [{ effectiveTo: null }, { effectiveTo: { gte: today } }] }, orderBy: { effectiveFrom: "desc" }, include: { transporter: { select: { name: true } } } },
        _count: { select: { trips: true } },
      },
    }),
    prisma.transporter.findMany({ where: { tenantId: actor.tenantId }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
    prisma.transport.count({ where: { tenantId: actor.tenantId, destinationLocationId: null } }),
  ]);

  const places: PlaceRow[] = locations.map((l) => ({ id: l.id, kind: l.kind, name: l.name, aliases: l.aliases.filter((a) => a !== l.name), state: l.state, active: l.active, tripsFrom: l._count.tripsFrom, tripsTo: l._count.tripsTo }));
  const laneRows: LaneRow[] = lanes.map((l) => ({
    id: l.id,
    origin: l.origin.name,
    destination: l.destination.name,
    distanceKm: l.distanceKm === null ? null : Number(l.distanceKm),
    standardTransitHours: l.standardTransitHours === null ? null : Number(l.standardTransitHours),
    trips: l._count.trips,
    rates: l.rateCards.map((c) => ({ id: c.id, transporter: c.transporter?.name ?? null, productType: c.productType, ratePerLiter: Number(c.ratePerLiter), effectiveFrom: c.effectiveFrom.toISOString().slice(0, 10), effectiveTo: c.effectiveTo?.toISOString().slice(0, 10) ?? null })),
  }));

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Places & lanes" />
      <p className="max-w-3xl text-sm text-muted-foreground">
        Every trip starts and ends at a place. Spellings are matched, so &ldquo;Kano Rd Stn&rdquo; and &ldquo;KANO ROAD&rdquo; are one place. A lane joins two places with its distance and normal transit time; its rate card is what dispatch offers as the transport rate.
      </p>
      <PlacesManager places={places} lanes={laneRows} transporters={transporters} unlinkedTrips={unlinked} canEdit={canEdit} />
    </div>
  );
}
