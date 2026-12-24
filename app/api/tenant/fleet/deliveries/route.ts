import { z } from "zod";
import { assertDropVolume, classifyDelivery } from "@/lib/fleet/delivery-type";
import { prisma } from "@/lib/db/client";
import { requireTenantActor, PERMISSIONS } from "@/lib/auth/guards";
import { audit, requestMeta } from "@/lib/auth/audit";
import { ok } from "@/lib/api/respond";
import { handleError, DomainError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { parsePagination, buildPageMeta } from "@/lib/api/pagination";
import { fleetModuleFilter } from "@/lib/auth/org-scope";
import { getAvailableVolume } from "@/lib/fleet/transport-volume";
import { idempotent } from "@/lib/api/idempotency";

const CreateSaleSchema = z.object({
  recipientType: z.enum(["CUSTOMER", "STATION"]),
  customerId: z.string().optional(),
  stationId: z.string().optional(),
  transportCostBorneBy: z.enum(["CLIENT", "COMPANY"]),
  transportId: z.string().min(1, "Transport is required"),
  litersDespatched: z.number().positive(),
  litersReceived: z.number().min(0).optional().nullable(),
  amountPerLiter: z.number().positive(),
  transportCostPerLiter: z.number().min(0).optional().default(0),
  // Q24 follow-up: the loading ticket's temperature and density at 15 °C, copied onto the
  // waybill a station delivery creates, so the receipt check can correct to 15 °C (ASTM 54B).
  loadingTemperatureC: z.coerce.number().min(-10).max(60).optional().nullable(),
  density15: z.coerce.number().min(653).max(1075).optional().nullable(),
}).superRefine((data, ctx) => {
  if (data.recipientType === "CUSTOMER" && !data.customerId) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Please select a customer", path: ["customerId"] });
  }
  if (data.recipientType === "STATION" && !data.stationId) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Please select a station", path: ["stationId"] });
  }
});

export async function GET(request: Request) {
  try {
    const actor = await requireTenantActor(PERMISSIONS.TENANT_FLEET_SALES_READ.key, "FLEET");
    const url = new URL(request.url);
    const { cursor, take } = parsePagination(url.searchParams);
    const status = url.searchParams.get("status");

    const rows = await prisma.delivery.findMany({
      where: {
        tenantId: actor.tenantId,
        ...fleetModuleFilter(actor),
        ...(status ? { status: status as any } : {}),
      },
      orderBy: { createdAt: "desc" },
      take,
      ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
      include: {
        customer: { select: { id: true, name: true } },
        station: { select: { id: true, name: true } },
        transport: {
          select: {
            id: true,
            truck: { select: { id: true, name: true } },
            transporter: { select: { id: true, name: true } },
          },
        },
      },
    });

    return ok(rows, buildPageMeta(rows, take));
  } catch (e) {
    return handleError(e);
  }
}

async function postHandler(request: Request) {
  try {
    await requireCsrf(request);
    const actor = await requireTenantActor(PERMISSIONS.TENANT_FLEET_SALES_WRITE.key, "FLEET");
    const body = CreateSaleSchema.parse(await request.json());
    const meta = requestMeta(request);

    // XOR validation
    if (body.customerId && body.stationId) {
      throw new DomainError(400, "invalid_input", "A Delivery cannot belong to both a customer and a station.");
    }

    // Capacity validation against transport
    const transportRecord = await prisma.transport.findUnique({
      where: { id: body.transportId },
      include: { deliveries: { select: { id: true, litersDespatched: true } } },
    });
    if (!transportRecord || transportRecord.tenantId !== actor.tenantId) {
      throw new DomainError(404, "not_found", "Transport not found.");
    }
    if (transportRecord.status === "COMPLETED" || transportRecord.status === "CANCELLED") {
      throw new DomainError(
        400,
        "invalid_state",
        "Cannot add deliveries to a transport that is finalized and marked as completed."
      );
    }
    const available = await getAvailableVolume(prisma, transportRecord.id);
    if (body.litersDespatched > available) {
      throw new DomainError(
        400,
        "invalid_volume",
        `Dispatch volume exceeds transport's available quantity (${available.toLocaleString()} L)`
      );
    }

    // null = not yet received (will be set after dipping). 0 is a valid received value.
    assertDropVolume({ despatched: body.litersDespatched, received: body.litersReceived ?? null, returned: 0 });

    const litersReceivedForCalc = body.litersReceived !== undefined && body.litersReceived !== null ? body.litersReceived : body.litersDespatched;
    const totalExpectedAmount = litersReceivedForCalc * body.amountPerLiter;
    
    const Delivery = await prisma.$transaction(async (tx) => {
      let organizationId: string | null = null;
      let stationOrgType: "INTERNAL" | "EXTERNAL" | null = null;
      if (body.stationId) {
        const station = await tx.station.findUnique({
          where: { id: body.stationId },
          select: { organizationId: true, organization: { select: { type: true } } }
        });
        organizationId = station?.organizationId ?? null;
        stationOrgType = station?.organization?.type ?? null;
      }
      const kind = classifyDelivery({ stationId: body.stationId, customerId: body.customerId, transportId: body.transportId, stationOrgType });

      const s = await tx.delivery.create({
        data: {
          tenantId: actor.tenantId,
          organizationId: organizationId,
          customerId: body.customerId ?? null,
          stationId: body.stationId ?? null,
          transportId: body.transportId ?? null,
          transportCostBorneBy: body.transportCostBorneBy,
          transportRate: body.transportCostPerLiter ?? 0,
          transportCost: (body.transportCostPerLiter ?? 0) * body.litersDespatched,
          litersDespatched: body.litersDespatched,
          litersReceived: body.litersReceived ?? null,
          amountPerLiter: body.amountPerLiter,
          totalExpectedAmount,
          deliveryType: kind.deliveryType,
          isTransfer: kind.isTransfer,
        },
        include: {
          customer: { select: { id: true, name: true } },
          station: { select: { id: true, name: true } }
        },
      });

      // Auto-generate Waybill if this distribution targets a station and comes from a transport
      if (s.stationId && s.transportId) {
        const t = await tx.transport.findUnique({
          where: { id: s.transportId },
          include: {
            truck: true,
            driver: true,
            transporter: true,
            order: true,
          }
        });

        if (t) {
          const station = await tx.station.findUnique({
            where: { id: s.stationId },
            select: { code: true, name: true }
          });
          const rawCode = station ? station.code : "DISP";
          const prefix = rawCode.replace(/-?\d+$/, "");
          const today = new Date().toISOString().split("T")[0].replace(/-/g, "");
          const randomNum = Math.floor(Math.random() * 900) + 100;
          const wbNumber = `WB-${prefix}-${today}-${t.productType ?? "PMS"}-${randomNum}`;

          const truckPlate = t.isOneTime
            ? (t.oneTimeTruckPlate || "N/A")
            : (t.truck?.plateNumber || t.truck?.name || "N/A");
          const driverName = t.isOneTime
            ? (t.oneTimeDriverName || "Unknown Driver")
            : (t.driver ? `${t.driver.firstName} ${t.driver.lastName}`.trim() : "Unknown Driver");
          const transportCompany = t.isOneTime
            ? (t.oneTimeTransporterName ?? null)
            : (t.transporter?.name ?? null);

          await tx.waybill.create({
            data: {
              tenantId: actor.tenantId,
              number: wbNumber,
              productType: (t.productType as any) ?? "PMS",
              litersLoaded: s.litersDespatched,
              truckPlate,
              driverName,
              driverPhone: t.driver?.phone ?? null,
              supplier: t.order?.supplier || "Fleet Management",
              transportCompany,
              loadingTemperatureC: body.loadingTemperatureC ?? null,
              density15: body.density15 ?? null,
              recordedById: actor.userId,
              allocations: {
                create: [{
                  tenantId: actor.tenantId,
                  stationId: s.stationId,
                  deliveryId: s.id,
                  litersToDispense: s.litersDespatched,
                  costPerLiter: s.amountPerLiter,
                  transportationCost: (body.transportCostPerLiter ?? 0) * body.litersDespatched,
                }]
              }
            }
          });
        }
      }
      return s;
    });

    await audit({
      actorType: "TENANT_USER",
      actorId: actor.userId,
      action: "fleet_delivery.create",
      tenantId: actor.tenantId,
      targetType: "Delivery",
      targetId: Delivery.id,
      after: {
        amount: Delivery.totalExpectedAmount,
        liters: Delivery.litersDespatched,
        target: Delivery.station?.name || Delivery.customer?.name || "Unknown",
      } as object,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });

    return ok({ Delivery });
  } catch (e) {
    return handleError(e);
  }
}

// ARCH-007: a retried submit with the same Idempotency-Key replays the first result.
export const POST = idempotent(postHandler);
