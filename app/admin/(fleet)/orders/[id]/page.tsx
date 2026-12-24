import { prisma } from "@/lib/db/client";
import { requireTenantPage } from "@/lib/auth/page-guards";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { redirect } from "next/navigation";
import { OrderDetailsManager } from "./order-details-manager";
import { calculateOrderPnlSummary } from "@/lib/fleet/order-pnl-summary";
import { loadOrderPnlOptionsForTenant } from "@/lib/fleet/pnl-context";
import { parseTenantSettings } from "@/lib/tenant/settings";
import { orderClosedState } from "@/lib/fleet/order-closed";

export default async function OrderDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const actor = await requireTenantPage(PERMISSIONS.TENANT_FLEET_ORDERS_READ.key);
  const pnlOptions = await loadOrderPnlOptionsForTenant(actor.tenantId);

  const order = await prisma.order.findUnique({
    where: { id },
    include: {
      supplierRecord: { select: { name: true, supplierType: true } },
      transports: {
        orderBy: { createdAt: "desc" },
        take: 100,
        include: {
          transporter: { select: { id: true, name: true } },
          truck: { select: { id: true, name: true, plateNumber: true, truckNumber: true } },
          driver: { select: { id: true, firstName: true, lastName: true } },
          lossLogs: true,
          deliveries: {
            include: {
              customer: { select: { id: true, name: true } },
              station: {
                select: {
                  id: true,
                  name: true,
                  latitude: true,
                  longitude: true,
                },
              },
              transactions: {
                where: { type: "INFLOW" },
                select: { type: true, amount: true },
              },
            },
          },
          transactions: {
            where: { category: "TRANSPORT_PAYMENT" },
            select: {
              id: true,
              amount: true,
              category: true,
              feeLeg: true,
              deliveryId: true,
            },
          },
        },
      },
    },
  });

  if (!order || order.tenantId !== actor.tenantId) {
    redirect("/admin/fleet/orders");
  }

  const [suppliers, depots, tenant] = await Promise.all([
    prisma.supplier.findMany({
      where: { tenantId: actor.tenantId },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
    prisma.depot.findMany({
      where: { tenantId: actor.tenantId },
      select: { id: true, name: true, latitude: true, longitude: true },
      orderBy: { name: "asc" },
    }),
    prisma.tenant.findUnique({
      where: { id: actor.tenantId },
      select: { settingsJson: true },
    }),
  ]);

  const serializedOrder = JSON.parse(JSON.stringify(order));
  const serializedDepots = JSON.parse(JSON.stringify(depots)) as {
    id: string;
    name: string;
    latitude: number | null;
    longitude: number | null;
  }[];
  const { summary: pnlSummary } = calculateOrderPnlSummary(order, pnlOptions);
  const serializedPnlSummary = JSON.parse(JSON.stringify(pnlSummary));
  const originToDepotFee = parseTenantSettings(tenant?.settingsJson).originToDepotFee;
  // FLT-001: Closed is derived (settled, last activity in a closed accounting month).
  const closedState = await orderClosedState(actor.tenantId, order.id);

  return (
    <OrderDetailsManager
      order={serializedOrder}
      lookups={{ suppliers, depots: serializedDepots }}
      pnlSummary={serializedPnlSummary}
      originToDepotFee={originToDepotFee}
      closedPeriod={closedState.closed ? closedState.period : null}
    />
  );
}
