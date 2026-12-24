import { z } from "zod";
import { findLane, resolveLocation } from "@/lib/fleet/master-data";
import { DomainError } from "@/lib/api/errors";
import { parseTenantSettings } from "@/lib/tenant/settings";
import { syncOrderStatus } from "@/lib/fleet/order-status";
import { assertOrderNotClosed } from "@/lib/fleet/order-closed";
import { prisma } from "@/lib/db/client";
import { requireTenantActor, PERMISSIONS } from "@/lib/auth/guards";
import { audit, requestMeta } from "@/lib/auth/audit";
import { ok } from "@/lib/api/respond";
import { handleError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { parsePagination, buildPageMeta } from "@/lib/api/pagination";
import { assertOrderLinkCapacity, asOrderLookupClient } from "@/lib/fleet/transport-order";
import { assertDispatchable } from "@/lib/fleet/compliance";
import { assertAssignable } from "@/lib/fleet/dispatch";

const CreateTransportSchema = z.object({
  orderId: z.string().optional().nullable(),
  productType: z.enum(["PMS", "AGO", "DPK", "LPG"]).optional().nullable(),
  /** Accept a transporter's invitation as part of dispatch (was /transports/fulfill). */
  invitationId: z.string().optional().nullable(),
  assignments: z.array(z.object({
    transporterId: z.string().nullish().or(z.literal("")),
    truckId: z.string().nullish().or(z.literal("")),
    driverId: z.string().nullish().or(z.literal("")),
    isOneTime: z.boolean().default(false).optional(),
    oneTimeTransporterName: z.string().optional().nullable(),
    oneTimeTruckPlate: z.string().optional().nullable(),
    oneTimeDriverName: z.string().optional().nullable(),
    destination: z.string().min(1),
    ratePerLiter: z.coerce.number().min(0),
    litersCarried: z.coerce.number().positive(),
  })).min(1, "At least one truck assignment is required").superRefine((data, ctx) => {
    data.forEach((assignment, index) => {
      if (assignment.isOneTime) {
        if (!assignment.oneTimeTransporterName) {
          ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Transporter name is required for one-time assignment", path: [index, "oneTimeTransporterName"] });
        }
        if (!assignment.oneTimeTruckPlate) {
          ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Truck plate is required for one-time assignment", path: [index, "oneTimeTruckPlate"] });
        }
        if (!assignment.oneTimeDriverName) {
          ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Driver name is required for one-time assignment", path: [index, "oneTimeDriverName"] });
        }
      } else {
        if (!assignment.transporterId) {
          ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Transporter ID is required", path: [index, "transporterId"] });
        }
      }
    });
  })
});

export async function GET(request: Request) {
  try {
    const actor = await requireTenantActor(PERMISSIONS.TENANT_FLEET_TRANSPORTS_READ.key, "FLEET");
    const url = new URL(request.url);
    const { cursor, take } = parsePagination(url.searchParams);
    const status = url.searchParams.get("status");

    const rows = await prisma.transport.findMany({
      where: {
        tenantId: actor.tenantId,
        ...(status ? { status: status as any } : {}),
      },
      orderBy: { createdAt: "desc" },
      take,
      ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
      include: {
        order: { select: { id: true, reference: true, productType: true } },
        transporter: { select: { id: true, name: true } },
        truck: { select: { id: true, name: true } },
        driver: { select: { id: true, firstName: true, lastName: true } },
        _count: { select: { deliveries: true } },
      },
    });

    return ok(rows, buildPageMeta(rows, take));
  } catch (e) {
    return handleError(e);
  }
}

export async function POST(request: Request) {
  try {
    await requireCsrf(request);
    const actor = await requireTenantActor(PERMISSIONS.TENANT_FLEET_TRANSPORTS_WRITE.key, "FLEET");
    const body = CreateTransportSchema.parse(await request.json());
    const meta = requestMeta(request);

    // FLT-002: each trip keeps the fleet settings it was dispatched under.
    const tenantRow = await prisma.tenant.findUnique({ where: { id: actor.tenantId }, select: { settingsJson: true } });
    const fleetSettingsSnapshot = parseTenantSettings(tenantRow?.settingsJson).fleet as object;
    const dispatchedAt = new Date();
    // FLT-001: no new trips on a Closed order.
    await assertOrderNotClosed(actor.tenantId, body.orderId);

    const transports = await prisma.$transaction(async (tx) => {
      const newLiters = body.assignments.reduce((sum, a) => sum + a.litersCarried, 0);

      if (body.orderId) {
        await assertOrderLinkCapacity(asOrderLookupClient(tx), actor.tenantId, body.orderId, newLiters);
      }

      // FLT-007: no dispatch with an expired licence, insurance or road-worthiness.
      await assertDispatchable(tx, actor.tenantId, body.assignments.filter((a) => !a.isOneTime));
      // FLT-003: capacity and one trip at a time per truck and driver.
      await assertAssignable(tx, actor.tenantId, body.assignments);

      if (body.invitationId) {
        const invitation = await tx.transportInvitation.findFirst({ where: { id: body.invitationId, tenantId: actor.tenantId }, select: { id: true } });
        if (!invitation) throw new DomainError(404, "not_found", "Invitation not found.");
        await tx.transportInvitation.update({ where: { id: invitation.id }, data: { status: "ACCEPTED", respondedAt: new Date() } });
      }

      // DM-007: every new trip is tied to master data: the order's depot as origin, the destination as a location.
      const order = body.orderId ? await tx.order.findFirst({ where: { id: body.orderId, tenantId: actor.tenantId }, select: { sourceDepot: true } }) : null;
      const origin = order?.sourceDepot ? await resolveLocation(tx as never, { tenantId: actor.tenantId, name: order.sourceDepot, kind: "DEPOT" }) : null;

      const results = [];
      for (const assignment of body.assignments) {
        const destination = await resolveLocation(tx as never, { tenantId: actor.tenantId, name: assignment.destination });
        const lane = await findLane(tx as never, actor.tenantId, origin?.id ?? null, destination.id);
        const t = await tx.transport.create({
          data: {
            tenantId: actor.tenantId,
            orderId: body.orderId ?? null,
            fleetSettingsSnapshot,
            departedAt: dispatchedAt,
            transporterId: assignment.isOneTime ? null : assignment.transporterId,
            truckId: assignment.isOneTime ? null : assignment.truckId,
            driverId: assignment.isOneTime ? null : assignment.driverId,
            isOneTime: !!assignment.isOneTime,
            oneTimeTransporterName: assignment.oneTimeTransporterName ?? null,
            oneTimeTruckPlate: assignment.oneTimeTruckPlate ?? null,
            oneTimeDriverName: assignment.oneTimeDriverName ?? null,
            destination: assignment.destination,
            originLocationId: origin?.id ?? null,
            destinationLocationId: destination.id,
            laneId: lane?.id ?? null,
            productType: body.productType ?? null,
            ratePerLiter: assignment.ratePerLiter,
            litersCarried: assignment.litersCarried,
          },
          include: {
            transporter: { select: { name: true } },
            truck: { select: { name: true, plateNumber: true } },
            driver: { select: { firstName: true, lastName: true, phone: true } },
          },
        });
        results.push(t);
      }
      return results;
    }, { maxWait: 5000, timeout: 20000 });

    // Audit after commit: audit() writes through its own client, which would
    // wait on this transaction's connection if called inside it.
    for (const t of transports) {
      await audit({
        module: "FLEET",
        actorType: "TENANT_USER",
        actorId: actor.userId,
        action: "transport.create",
        tenantId: actor.tenantId,
        targetType: "Transport",
        targetId: t.id,
        after: {
          destination: t.destination,
          transporter: t.isOneTime ? t.oneTimeTransporterName : t.transporter?.name,
          truck: t.isOneTime ? t.oneTimeTruckPlate : (t.truck?.name || "Any Truck"),
          litersCarried: t.litersCarried
        } as object,
        ip: meta.ip,
        userAgent: meta.userAgent,
      });
    }

    // FLT-001: order status follows its trips and payments.
    await syncOrderStatus(body.orderId);
    return ok({ transports });
  } catch (e) {
    return handleError(e);
  }
}
