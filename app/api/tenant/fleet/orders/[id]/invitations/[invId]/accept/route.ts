import { NextResponse } from "next/server";
import { findLane, resolveLocation } from "@/lib/fleet/master-data";
import { syncOrderStatus } from "@/lib/fleet/order-status";
import { prisma } from "@/lib/db/client";
import { requireTenantActor, withTenantContext } from "@/lib/auth/guards";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { audit, requestMeta } from "@/lib/auth/audit";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { assertDispatchable } from "@/lib/fleet/compliance";

export async function POST(req: Request, { params }: { params: Promise<{ id: string, invId: string }> }) {
  try {
    await requireCsrf(req);
    const { id, invId } = await params;
    const actor = await requireTenantActor(PERMISSIONS.TENANT_FLEET_ORDERS_WRITE.key, "FLEET");

    return await withTenantContext(actor, async () => {
      const invitation = await prisma.transportInvitation.findUnique({
        where: { id: invId, orderId: id },
        include: { order: true }
      });

      if (!invitation) {
        return NextResponse.json({ error: "Invitation not found" }, { status: 404 });
      }

      if (invitation.status !== "PENDING") {
        return NextResponse.json({ error: "Invitation is not pending" }, { status: 400 });
      }

      // FLT-007: no dispatch with an expired licence, insurance or road-worthiness.
      await assertDispatchable(prisma, actor.tenantId, [{ truckId: invitation.truckId, driverId: invitation.driverId }]);

      // DM-007: tie the trip to master data (origin from the order's depot).
      const order = await prisma.order.findFirst({ where: { id, tenantId: actor.tenantId }, select: { sourceDepot: true } });
      const origin = order?.sourceDepot ? await resolveLocation(prisma, { tenantId: actor.tenantId, name: order.sourceDepot, kind: "DEPOT" }) : null;
      const destination = await resolveLocation(prisma, { tenantId: actor.tenantId, name: invitation.destination });
      const lane = await findLane(prisma, actor.tenantId, origin?.id ?? null, destination.id);

      // Convert invitation to Transport
      const transport = await prisma.transport.create({
        data: {
          tenantId: actor.tenantId,
          orderId: id,
          transporterId: invitation.transporterId,
          truckId: invitation.truckId || undefined,
          driverId: invitation.driverId || undefined,
          destination: invitation.destination,
          originLocationId: origin?.id ?? null,
          destinationLocationId: destination.id,
          laneId: lane?.id ?? null,
          litersCarried: invitation.litersRequested,
          ratePerLiter: invitation.ratePerLiter || 0,
          status: "IN_TRANSIT",
        }
      });

      await prisma.transportInvitation.update({
        where: { id: invId },
        data: {
          status: "ACCEPTED",
          respondedAt: new Date(),
        }
      });

      const meta = requestMeta(req);
      await audit({
        module: "FLEET",
        actorType: "TENANT_USER",
        actorId: actor.userId,
        action: "invitation.accept",
        tenantId: actor.tenantId,
        targetType: "TransportInvitation",
        targetId: invId,
        before: { status: "PENDING" },
        after: { status: "ACCEPTED", transportId: transport.id },
        ip: meta.ip,
        userAgent: meta.userAgent,
      });

      // FLT-001: order status follows its trips and payments.
      await syncOrderStatus(id);
      return NextResponse.json({ data: transport });
    });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: err.status || 500 });
  }
}
