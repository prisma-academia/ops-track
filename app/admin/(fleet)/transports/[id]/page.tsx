import { prisma } from "@/lib/db/client";
import { TripIncidents } from "@/components/fleet/trip-incidents";
import { TripMilestones } from "@/components/fleet/trip-milestones";
import { requireTenantPage } from "@/lib/auth/page-guards";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { notFound } from "next/navigation";
import { TransportDetailsManager } from "./transport-details-manager";
import { parseTenantSettings } from "@/lib/tenant/settings";


export default async function TransportDetailsPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ tab?: string }>;
}) {
  const actor = await requireTenantPage(PERMISSIONS.TENANT_FLEET_TRANSPORTS_READ.key);
  const { id } = await params;
  const { tab } = await searchParams;

  const transport = await prisma.transport.findFirst({
    where: { id, tenantId: actor.tenantId },
    include: {
      order: {
        include: {
          supplierRecord: { select: { name: true, supplierType: true } },
        },
      },
      transporter: true,
      truck: true,
      driver: true,
      lossLogs: {
        orderBy: { createdAt: "desc" }
      },
      deliveries: {
        include: { customer: true, station: true }
      },
      transactions: {
        orderBy: { createdAt: "desc" },
        include: {
          delivery: {
            include: { customer: true, station: true },
          },
        },
      },
    },
  });

  if (!transport) {
    notFound();
  }

  const additionalTransactions = await prisma.transaction.findMany({
    where: {
      tenantId: actor.tenantId,
      category: "EXPENSE",
      transportId: null,
      ...(transport.orderId ? { orderId: transport.orderId } : {}),
      truckId: transport.truckId,
    },
    orderBy: { createdAt: "desc" }
  });

  if (additionalTransactions.length > 0) {
    transport.transactions = [
      ...transport.transactions,
      ...additionalTransactions.map((t) => ({ ...t, delivery: null })),
    ].sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
  }

  const [orders, tenant] = await Promise.all([
    prisma.order.findMany({
      where: { tenantId: actor.tenantId, status: { in: ["PENDING", "CONFIRMED", "ASSIGNED"] } },
      select: {
        id: true,
        reference: true,
        sourceDepot: true,
        litersOrdered: true,
        transports: {
          where: { status: { not: "CANCELLED" } },
          select: { litersCarried: true },
        },
      },
      orderBy: { createdAt: "desc" },
    }),
    prisma.tenant.findUnique({
      where: { id: actor.tenantId },
      select: { settingsJson: true },
    }),
  ]);

  const settings = parseTenantSettings(tenant?.settingsJson);
  const initialTab =
    tab === "distribution" || tab === "losses" || tab === "payments" ? tab : "overview";

  const incidents = await prisma.tripIncident.findMany({ where: { tenantId: actor.tenantId, transportId: transport.id }, orderBy: { occurredAt: "desc" } });

  return (
    <div className="space-y-6">
      <TransportDetailsManager 
        transport={JSON.parse(JSON.stringify(transport))} 
        orders={JSON.parse(JSON.stringify(orders))}
        originToDepotFee={settings.originToDepotFee}
        initialTab={initialTab}
      />
      <TripMilestones
        transportId={transport.id}
        status={transport.status}
        createdAt={transport.createdAt.toISOString()}
        loadedAt={transport.loadedAt?.toISOString() ?? null}
        departedAt={transport.departedAt?.toISOString() ?? null}
        arrivedAt={transport.arrivedAt?.toISOString() ?? null}
        completedAt={transport.completedAt?.toISOString() ?? null}
        cancelledAt={transport.cancelledAt?.toISOString() ?? null}
      />
      <TripIncidents
        transportId={transport.id}
        inTransit={transport.status === "IN_TRANSIT"}
        incidents={incidents.map((i) => ({
          id: i.id,
          type: i.type,
          status: i.status,
          occurredAt: i.occurredAt.toISOString(),
          location: i.location,
          description: i.description,
          litresLost: Number(i.litresLost),
          cost: Number(i.cost),
          economicImpact: i.economicImpact,
          claimStatus: i.claimStatus,
          claimRef: i.claimRef,
          claimAmount: i.claimAmount === null ? null : Number(i.claimAmount),
          recoveredAmount: i.recoveredAmount === null ? null : Number(i.recoveredAmount),
          resolution: i.resolution,
        }))}
      />
    </div>
  );
}
