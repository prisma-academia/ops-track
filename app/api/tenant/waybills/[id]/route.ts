import { z } from "zod";
import { prisma } from "@/lib/db/client";
import { requireTenantActor, PERMISSIONS } from "@/lib/auth/guards";
import { audit, requestMeta } from "@/lib/auth/audit";
import { ok } from "@/lib/api/respond";
import { handleError, DomainError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { resolveWaybillTransportInfo } from "@/lib/waybill-transport";
import { assessArrival, normaliseSeals } from "@/lib/receiving/arrival-checks";
import { s3Configured } from "@/lib/storage/s3";
import { createStationTicket } from "@/lib/tickets/ticket-service";
import { logger } from "@/lib/logger";

const DeliverWaybillSchema = z.object({
  litersReceived: z.coerce.number().positive().optional().nullable(),
  tankId: z.string().optional().nullable(),
  gpsLatitude: z.number().optional().nullable(),
  gpsLongitude: z.number().optional().nullable(),
  pictures: z.array(z.string()).optional(),
  arrivalTime: z.string().optional().nullable(),
  truckNumberVerified: z.boolean().optional(),
  driverVerified: z.boolean().optional(),
  waybillVerified: z.boolean().optional(),
  arrivalPictures: z.array(z.string()).optional(),
  // INV-001 (US-5.1): seals as found and what was wrong if a check failed.
  sealIntact: z.boolean().optional().nullable(),
  sealNumbers: z.array(z.string().trim().max(40)).max(12).optional(),
  arrivalNotes: z.string().trim().max(1000).optional().nullable(),
  // Q24: the loading ticket's temperature and density at 15 °C, if not entered when the waybill was created.
  loadingTemperatureC: z.coerce.number().min(-10).max(60).optional().nullable(),
  density15: z.coerce.number().min(653).max(1075).optional().nullable(),
});

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const actor = await requireTenantActor(PERMISSIONS.TENANT_WAYBILLS_READ.key, "STATION");

    const allocation = await prisma.waybillAllocation.findUnique({
      where: { id },
      include: {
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
        dippings: {
          include: {
            tank: true,
            recordedBy: {
              select: { firstName: true, lastName: true }
            }
          },
          orderBy: {
            createdAt: 'asc'
          }
        }
      },
    });

    if (!allocation || allocation.tenantId !== actor.tenantId) {
      throw new DomainError(404, "not_found", "Waybill allocation not found.");
    }

    const transport = allocation.delivery?.transport || allocation.waybill.allocations?.find((wa: any) => wa.delivery?.transport)?.delivery?.transport;
    const tInfo = resolveWaybillTransportInfo(transport, allocation.waybill);

    const mapped = {
      id: allocation.id,
      stationId: allocation.stationId,
      number: allocation.waybill.number,
      productType: allocation.waybill.productType,
      litersLoaded: Number(allocation.litersToDispense),
      litersReceived: allocation.litersReceived != null ? Number(allocation.litersReceived) : null,
      truckPlate: tInfo.truckPlate,
      driverName: tInfo.driverName,
      driverPhone: allocation.waybill.driverPhone,
      status: allocation.status,
      gpsLatitude: allocation.gpsLatitude ? Number(allocation.gpsLatitude) : null,
      gpsLongitude: allocation.gpsLongitude ? Number(allocation.gpsLongitude) : null,
      pictures: allocation.waybill.pictures || [],
      arrivalPictures: allocation.arrivalPictures || [],
      deliveryDatetime: allocation.waybill.deliveryDatetime?.toISOString() ?? null,
      arrivalTime: allocation.arrivalTime?.toISOString() ?? null,
      supplier: allocation.waybill.supplier,
      depot: allocation.waybill.depot,
      transportCompany: tInfo.transportCompany,
      truckNumberVerified: allocation.truckNumberVerified,
      driverVerified: allocation.driverVerified,
      waybillVerified: allocation.waybillVerified,
      sealIntact: allocation.sealIntact,
      sealNumbers: allocation.sealNumbers,
      arrivalNotes: allocation.arrivalNotes,
      arrivalPhotoCount: allocation.arrivalPhotoKeys.length,
      dispatchedAt: allocation.waybill.dispatchedAt.toISOString(),
      deliveredAt: allocation.deliveredAt?.toISOString() ?? null,
      recordedById: allocation.waybill.recordedById,
      recordedBy: allocation.waybill.recordedBy,
      station: allocation.station,
      dippings: allocation.dippings,
      isOneTime: tInfo.isOneTime,
      oneTimeTransporterName: tInfo.oneTimeTransporterName,
      oneTimeTruckPlate: tInfo.oneTimeTruckPlate,
      oneTimeDriverName: tInfo.oneTimeDriverName,
    };

    return ok(mapped);
  } catch (e) {
    return handleError(e);
  }
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    await requireCsrf(request);
    const { id } = await params;
    const actor = await requireTenantActor(PERMISSIONS.TENANT_WAYBILLS_WRITE.key, "STATION");
    const body = DeliverWaybillSchema.parse(await request.json());
    const meta = requestMeta(request);

    const existing = await prisma.waybillAllocation.findUnique({
      where: { id },
      include: { waybill: true }
    });
    if (!existing || existing.tenantId !== actor.tenantId) {
      throw new DomainError(404, "not_found", "Waybill allocation not found.");
    }

    if (existing.status !== "DISPATCHED") {
      throw new DomainError(409, "already_processed", `Waybill allocation status is currently: ${existing.status}`);
    }

    const existingPictures = Array.isArray(existing.waybill.pictures) ? existing.waybill.pictures : [];
    const incomingPictures = Array.isArray(body.pictures) ? body.pictures : [];
    const updatedPictures = [...existingPictures, ...incomingPictures];

    // INV-001 (US-5.1): every arrival check answered, a note for any that failed, and a photo
    // when private storage is set up. Older apps that send only the three ticks must also send seals.
    const answers = {
      truckNumberVerified: body.truckNumberVerified,
      driverVerified: body.driverVerified,
      waybillVerified: body.waybillVerified,
      sealIntact: body.sealIntact !== undefined ? body.sealIntact : existing.sealIntact,
    };
    const photos = existing.arrivalPhotoKeys.length + (body.arrivalPictures ?? existing.arrivalPictures ?? []).length;
    const notes = body.arrivalNotes !== undefined ? body.arrivalNotes : existing.arrivalNotes;
    const assessment = assessArrival({ ...answers, photos, photosRequired: s3Configured(), notes });
    if (assessment.error) throw new DomainError(400, assessment.error.code, assessment.error.message);

    // INV-002: no "quick complete". Arrival ends at DELIVERED; litres received come only from
    // the discharge dips (before/after per tank), which also move stock. Older apps may still send
    // tankId/litersReceived here; they are ignored.

    // Claim the arrival so two confirmations at once apply once.
    const claimed = await prisma.waybillAllocation.updateMany({ where: { id, tenantId: actor.tenantId, status: "DISPATCHED" }, data: { status: "DELIVERED" } });
    if (!claimed.count) throw new DomainError(409, "already_processed", "This arrival was just confirmed by someone else.");
    const allocation = await prisma.waybillAllocation.update({
      where: { id },
      data: {
        status: "DELIVERED",
        sealIntact: answers.sealIntact,
        sealNumbers: body.sealNumbers ? normaliseSeals(body.sealNumbers) : existing.sealNumbers,
        arrivalNotes: notes?.trim() || null,
        arrivalCheckedById: actor.userId,
        gpsLatitude: body.gpsLatitude !== undefined ? body.gpsLatitude : existing.gpsLatitude,
        gpsLongitude: body.gpsLongitude !== undefined ? body.gpsLongitude : existing.gpsLongitude,
        arrivalTime: body.arrivalTime ? new Date(body.arrivalTime) : existing.arrivalTime,
        truckNumberVerified: body.truckNumberVerified ?? existing.truckNumberVerified,
        driverVerified: body.driverVerified ?? existing.driverVerified,
        waybillVerified: body.waybillVerified ?? existing.waybillVerified,
        arrivalPictures: body.arrivalPictures ?? (Array.isArray(existing.arrivalPictures) ? existing.arrivalPictures : []),
        deliveredAt: new Date(),
      },
      include: {
        waybill: {
          include: {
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
      }
    });


    // Update dispatch pictures if any new dispatch pictures were uploaded
    if (body.pictures && body.pictures.length > 0) {
      await prisma.waybill.update({
        where: { id: existing.waybillId },
        data: {
          pictures: updatedPictures
        }
      });
    }
    if (body.loadingTemperatureC !== undefined || body.density15 !== undefined) {
      await prisma.waybill.update({
        where: { id: existing.waybillId },
        data: {
          ...(body.loadingTemperatureC !== undefined ? { loadingTemperatureC: body.loadingTemperatureC } : {}),
          ...(body.density15 !== undefined ? { density15: body.density15 } : {}),
        },
      });
    }


    await audit({
      actorType: "TENANT_USER",
      actorId: actor.userId,
      action: "waybill.deliver",
      tenantId: actor.tenantId,
      targetType: "WaybillAllocation",
      targetId: allocation.id,
      before: { status: existing.status } as object,
      after: {
        status: allocation.status,
        litersLoaded: Number(allocation.litersToDispense),
        litersReceived: allocation.litersReceived != null ? Number(allocation.litersReceived) : null,
        checksFailed: assessment.failed,
        variance: Number(allocation.litersToDispense) - (allocation.litersReceived != null ? Number(allocation.litersReceived) : 0),
      } as object,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });

    // A failed check doesn't stop the receipt, but someone has to look at it.
    if (assessment.failed.length) {
      try {
        await createStationTicket({
          tenantId: actor.tenantId,
          stationId: allocation.stationId,
          raisedById: actor.userId,
          origin: "SYSTEM",
          category: "INCIDENT_REPORT",
          title: `Arrival check failed: waybill ${allocation.waybill.number}`,
          description: `On arrival the ${assessment.failed.join(", ")} did not check out. Note: ${(notes ?? "").trim()}`,
        });
      } catch (err) {
        logger.error({ err, allocationId: allocation.id }, "arrival_check_ticket_failed");
      }
    }

    const transport = allocation.delivery?.transport || (allocation.waybill as any)?.allocations?.find((wa: any) => wa.delivery?.transport)?.delivery?.transport;
    const tInfo = resolveWaybillTransportInfo(transport, allocation.waybill);

    const mapped = {
      id: allocation.id,
      stationId: allocation.stationId,
      number: allocation.waybill.number,
      productType: allocation.waybill.productType,
      litersLoaded: Number(allocation.litersToDispense),
      litersReceived: allocation.litersReceived != null ? Number(allocation.litersReceived) : null,
      truckPlate: tInfo.truckPlate,
      driverName: tInfo.driverName,
      driverPhone: allocation.waybill.driverPhone,
      status: allocation.status,
      gpsLatitude: allocation.gpsLatitude ? Number(allocation.gpsLatitude) : null,
      gpsLongitude: allocation.gpsLongitude ? Number(allocation.gpsLongitude) : null,
      pictures: updatedPictures,
      arrivalPictures: allocation.arrivalPictures || [],
      deliveryDatetime: allocation.waybill.deliveryDatetime?.toISOString() ?? null,
      arrivalTime: allocation.arrivalTime?.toISOString() ?? null,
      supplier: allocation.waybill.supplier,
      depot: allocation.waybill.depot,
      transportCompany: tInfo.transportCompany,
      truckNumberVerified: allocation.truckNumberVerified,
      driverVerified: allocation.driverVerified,
      waybillVerified: allocation.waybillVerified,
      sealIntact: allocation.sealIntact,
      sealNumbers: allocation.sealNumbers,
      arrivalNotes: allocation.arrivalNotes,
      arrivalPhotoCount: allocation.arrivalPhotoKeys.length,
      checksFailed: assessment.failed,
      dispatchedAt: allocation.waybill.dispatchedAt.toISOString(),
      deliveredAt: allocation.deliveredAt?.toISOString() ?? null,
      recordedById: allocation.waybill.recordedById,
      stationId_number: `${allocation.stationId}_${allocation.waybill.number}`,
      isOneTime: tInfo.isOneTime,
      oneTimeTransporterName: tInfo.oneTimeTransporterName,
      oneTimeTruckPlate: tInfo.oneTimeTruckPlate,
      oneTimeDriverName: tInfo.oneTimeDriverName,
    };

    return ok({ waybill: mapped });
  } catch (e) {
    console.error("PATCH /api/tenant/waybills/[id] ERROR:", e);
    return handleError(e);
  }
}
