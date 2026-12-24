import { z } from "zod";
import { prisma } from "@/lib/db/client";
import { requireTenantActor, PERMISSIONS } from "@/lib/auth/guards";
import { audit, requestMeta } from "@/lib/auth/audit";
import { ok } from "@/lib/api/respond";
import { handleError, DomainError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { parsePagination, buildPageMeta, parseOffsetPagination, buildOffsetPageMeta } from "@/lib/api/pagination";
import { sendPushNotification } from "@/lib/notifications";
import { resolveActiveOrgId } from "@/lib/auth/org-scope";
import { resolveWaybillTransportInfo } from "@/lib/waybill-transport";

const CreateWaybillSchema = z.object({
  number: z.string().min(1).max(50),
  productType: z.enum(["PMS", "AGO", "DPK", "LPG"]),
  litersLoaded: z.coerce.number().positive(),
  truckPlate: z.string().min(1).max(20),
  driverName: z.string().min(1).max(100),
  driverPhone: z.string().optional().nullable(),
  pictures: z.array(z.string()).optional(),
  deliveryDatetime: z.string().optional().nullable(),
  supplier: z.string().min(1, "Supplier is required"),
  depot: z.string().optional().nullable(),
  transportCompany: z.string().optional().nullable(),
  // Q24: from the loading ticket, optional (litres loaded are at 15 °C).
  loadingTemperatureC: z.coerce.number().min(-10).max(60).optional().nullable(),
  density15: z.coerce.number().min(653).max(1075).optional().nullable(),
  allocations: z.array(z.object({
    stationId: z.string().min(1),
    stationRequestId: z.string().optional(),
    litersToDispense: z.coerce.number().positive(),
    costPerLiter: z.coerce.number().positive(),
    transportationCost: z.coerce.number().nonnegative(),
  })).min(1, "At least one station assignment is required"),
}).refine((data) => {
  const sum = data.allocations.reduce((acc, a) => acc + Number(a.litersToDispense), 0);
  return Math.abs(sum - data.litersLoaded) < 0.01;
}, {
  message: "The sum of station allocations must equal the total liters loaded.",
  path: ["litersLoaded"]
});

export async function GET(request: Request) {
  try {
    const actor = await requireTenantActor(PERMISSIONS.TENANT_WAYBILLS_READ.key, "STATION");
    const url = new URL(request.url);
    const useOffset = url.searchParams.has("page");
    const stationId = url.searchParams.get("stationId") || undefined;
    const status = url.searchParams.get("status") || undefined;
    const product = url.searchParams.get("product") || undefined;
    const loadedMin = url.searchParams.get("loadedMin") ? Number(url.searchParams.get("loadedMin")) : undefined;
    const loadedMax = url.searchParams.get("loadedMax") ? Number(url.searchParams.get("loadedMax")) : undefined;
    const dateStart = url.searchParams.get("dateStart") ? new Date(url.searchParams.get("dateStart") as string) : undefined;
    const dateEnd = url.searchParams.get("dateEnd") ? new Date(url.searchParams.get("dateEnd") as string) : undefined;

    const activeOrgId = await resolveActiveOrgId(actor);
    const orgStationFilter = activeOrgId ? { station: { organizationId: activeOrgId } } : {};

    const include = {
      station: {
        select: {
          id: true,
          name: true,
          code: true,
        },
      },
      delivery: {
        include: {
          transport: {
            include: {
              transporter: true,
              truck: true,
              driver: true,
            },
          },
        },
      },
      waybill: {
        include: {
          recordedBy: {
            select: {
              id: true,
              email: true,
              firstName: true,
              lastName: true,
            },
          },
          allocations: {
            include: {
              delivery: {
                include: {
                  transport: {
                    include: {
                      transporter: true,
                      truck: true,
                      driver: true,
                    },
                  },
                },
              },
            },
          },
        },
      },
    };

    let allocations: any[] = [];
    let meta: any = {};

    if (useOffset) {
      const { page, take, skip } = parseOffsetPagination(url.searchParams);
      const [totalCount, rawRows] = await Promise.all([
        prisma.waybillAllocation.count({
          where: { 
            tenantId: actor.tenantId,
            ...(stationId ? { stationId } : {}),
            ...(status ? { status: status as any } : {}),
            ...orgStationFilter,
            waybill: {
              ...(product ? { productType: product as any } : {}),
              ...(loadedMin !== undefined || loadedMax !== undefined ? { litersLoaded: { gte: loadedMin, lte: loadedMax } } : {}),
              ...(dateStart || dateEnd ? { dispatchedAt: { gte: dateStart, lte: dateEnd } } : {}),
            }
          },
        }),
        prisma.waybillAllocation.findMany({
          where: { 
            tenantId: actor.tenantId,
            ...(stationId ? { stationId } : {}),
            ...(status ? { status: status as any } : {}),
            ...orgStationFilter,
            waybill: {
              ...(product ? { productType: product as any } : {}),
              ...(loadedMin !== undefined || loadedMax !== undefined ? { litersLoaded: { gte: loadedMin, lte: loadedMax } } : {}),
              ...(dateStart || dateEnd ? { dispatchedAt: { gte: dateStart, lte: dateEnd } } : {}),
            }
          },
          orderBy: { waybill: { dispatchedAt: "desc" } },
          take,
          skip,
          include,
        }),
      ]);
      allocations = rawRows;
      meta = buildOffsetPageMeta(totalCount, page, take);
    } else {
      const { cursor, take } = parsePagination(url.searchParams);
  
      allocations = await prisma.waybillAllocation.findMany({
        where: { 
          tenantId: actor.tenantId,
          ...(stationId ? { stationId } : {}),
          ...(status ? { status: status as any } : {}),
          ...orgStationFilter,
          waybill: {
            ...(product ? { productType: product as any } : {}),
            ...(loadedMin !== undefined || loadedMax !== undefined ? { litersLoaded: { gte: loadedMin, lte: loadedMax } } : {}),
            ...(dateStart || dateEnd ? { dispatchedAt: { gte: dateStart, lte: dateEnd } } : {}),
          }
        },
        orderBy: { waybill: { dispatchedAt: "desc" } },
        take,
        ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
        include,
      });
      meta = buildPageMeta(allocations, take);
    }

    const mapped = allocations.map((a) => {
      const transport = a.delivery?.transport || a.waybill?.allocations?.find((wa: any) => wa.delivery?.transport)?.delivery?.transport;
      const tInfo = resolveWaybillTransportInfo(transport, a.waybill);

      return {
        id: a.id, // Return allocation ID as waybill ID for the mobile client
        stationId: a.stationId,
        number: a.waybill.number,
        productType: a.waybill.productType,
        litersLoaded: Number(a.litersToDispense),
        litersReceived: a.litersReceived != null ? Number(a.litersReceived) : null,
        truckPlate: tInfo.truckPlate,
        driverName: tInfo.driverName,
        driverPhone: a.waybill.driverPhone,
        status: a.status,
        gpsLatitude: a.gpsLatitude ? Number(a.gpsLatitude) : null,
        gpsLongitude: a.gpsLongitude ? Number(a.gpsLongitude) : null,
        pictures: a.waybill.pictures || [],
        arrivalPictures: a.arrivalPictures || [],
        deliveryDatetime: a.waybill.deliveryDatetime?.toISOString() ?? null,
        arrivalTime: a.arrivalTime?.toISOString() ?? null,
        supplier: a.waybill.supplier,
        depot: a.waybill.depot,
        transportCompany: tInfo.transportCompany,
        truckNumberVerified: a.truckNumberVerified,
        driverVerified: a.driverVerified,
        waybillVerified: a.waybillVerified,
        dispatchedAt: a.waybill.dispatchedAt.toISOString(),
        deliveredAt: a.deliveredAt?.toISOString() ?? null,
        recordedById: a.waybill.recordedById,
        recordedBy: a.waybill.recordedBy,
        station: a.station,
        isOneTime: tInfo.isOneTime,
        oneTimeTransporterName: tInfo.oneTimeTransporterName,
        oneTimeTruckPlate: tInfo.oneTimeTruckPlate,
        oneTimeDriverName: tInfo.oneTimeDriverName,
      };
    });

    return ok(mapped, meta);
  } catch (e) {
    return handleError(e);
  }
}

export async function POST(request: Request) {
  try {
    await requireCsrf(request);
    const actor = await requireTenantActor(PERMISSIONS.TENANT_WAYBILLS_WRITE.key, "STATION");
    const body = CreateWaybillSchema.parse(await request.json());
    const meta = requestMeta(request);

    // Verify all station ownerships
    const stationIds = body.allocations.map(a => a.stationId);
    const stations = await prisma.station.findMany({
      where: { id: { in: stationIds }, tenantId: actor.tenantId }
    });
    if (stations.length !== new Set(stationIds).size) {
      throw new DomainError(404, "not_found", "One or more stations not found or belong to a different tenant.");
    }

    // Verify waybill number uniqueness within this tenant
    const existing = await prisma.waybill.findUnique({
      where: {
        tenantId_number: {
          tenantId: actor.tenantId,
          number: body.number,
        },
      },
    });
    if (existing) {
      throw new DomainError(409, "waybill_exists", "Waybill number already exists in this tenant.");
    }

    const waybill = await prisma.$transaction(async (tx) => {
      const w = await tx.waybill.create({
        data: {
          tenantId: actor.tenantId,
          number: body.number,
          productType: body.productType,
          litersLoaded: body.litersLoaded,
          truckPlate: body.truckPlate,
          driverName: body.driverName,
          driverPhone: body.driverPhone ?? null,
          pictures: body.pictures ?? [],
          deliveryDatetime: body.deliveryDatetime ? new Date(body.deliveryDatetime) : null,
          supplier: body.supplier ?? null,
          depot: body.depot ?? null,
          transportCompany: body.transportCompany ?? null,
          loadingTemperatureC: body.loadingTemperatureC ?? null,
          density15: body.density15 ?? null,
          recordedById: actor.userId,
          allocations: {
            create: body.allocations.map(a => ({
              tenantId: actor.tenantId,
              stationId: a.stationId,
              litersToDispense: a.litersToDispense,
              costPerLiter: a.costPerLiter,
              transportationCost: a.transportationCost,
            }))
          }
        },
        include: {
          allocations: true
        }
      });



      return w;
    }, { timeout: 15000 });

    await audit({
      actorType: "TENANT_USER",
      actorId: actor.userId,
      action: "waybill.dispatch",
      tenantId: actor.tenantId,
      targetType: "Waybill",
      targetId: waybill.id,
      after: { number: waybill.number, litersLoaded: waybill.litersLoaded, allocationsCount: waybill.allocations.length } as object,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });

    // Notify assigned staff for each allocated station
    try {
      const stationsWithStaff = await prisma.station.findMany({
        where: {
          id: { in: stationIds },
          tenantId: actor.tenantId,
        },
        include: {
          staff: {
            select: {
              id: true,
              expoPushTokens: true,
            },
          },
        },
      });

      for (const station of stationsWithStaff) {
        const allocation = waybill.allocations.find((a) => a.stationId === station.id);
        if (!allocation) continue;

        // Gather all push tokens for staff assigned to this station
        const tokens = station.staff.flatMap((s) => s.expoPushTokens);
        if (tokens.length === 0) continue;

        const liters = Number(allocation.litersToDispense).toLocaleString();
        const product = waybill.productType;
        const title = "New Dispatch Assigned";
        const notifBody = `A new dispatch of ${liters} L of ${product} has been created for ${station.name} (Waybill: #${waybill.number}).`;

        await sendPushNotification(
          tokens,
          title,
          notifBody,
          {
            waybillId: waybill.id,
            allocationId: allocation.id,
            stationId: station.id,
            action: "waybill.assigned",
          }
        );
      }
    } catch (err) {
      console.error("Failed to send waybill push notifications:", err);
    }

    return ok({ waybill });
  } catch (e) {
    return handleError(e);
  }
}
