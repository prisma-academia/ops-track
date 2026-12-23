import { prisma } from "@/lib/db/client";
import { requireTenantActor, PERMISSIONS } from "@/lib/auth/guards";
import { audit, requestMeta } from "@/lib/auth/audit";
import { ok } from "@/lib/api/respond";
import { handleError, DomainError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { parsePagination, buildPageMeta, parseOffsetPagination, buildOffsetPageMeta } from "@/lib/api/pagination";
import { OpenShiftInput, openShift } from "@/lib/station/shifts";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id: stationId } = await params;
    const actor = await requireTenantActor(PERMISSIONS.TENANT_SHIFTS_READ.key, "STATION");
    const url = new URL(request.url);
    const useOffset = url.searchParams.has("page");

    // Verify station ownership
    const station = await prisma.station.findUnique({ where: { id: stationId } });
    if (!station || station.tenantId !== actor.tenantId) {
      throw new DomainError(404, "not_found", "Station not found.");
    }

    const include = {
      nozzle: {
        include: {
          pump: {
            include: {
              tank: true,
            },
          },
        },
      },
      attendant: {
        select: {
          id: true,
          email: true,
          firstName: true,
          lastName: true,
        },
      },
      reconciledBy: {
        select: {
          id: true,
          email: true,
          firstName: true,
          lastName: true,
        },
      },
    };

    let rows: any[] = [];
    let meta: any = {};

    if (useOffset) {
      const { page, take, skip } = parseOffsetPagination(url.searchParams);
      const [totalCount, rawRows] = await Promise.all([
        prisma.shiftLog.count({
          where: {
            tenantId: actor.tenantId,
            nozzle: {
              pump: {
                stationId,
              },
            },
          },
        }),
        prisma.shiftLog.findMany({
          where: {
            tenantId: actor.tenantId,
            nozzle: {
              pump: {
                stationId,
              },
            },
          },
          orderBy: { shiftDate: "desc" },
          take,
          skip,
          include,
        }),
      ]);
      rows = rawRows;
      meta = buildOffsetPageMeta(totalCount, page, take);
    } else {
      const { cursor, take } = parsePagination(url.searchParams);
      
      rows = await prisma.shiftLog.findMany({
        where: {
          tenantId: actor.tenantId,
          nozzle: {
            pump: {
              stationId,
            },
          },
        },
        orderBy: { shiftDate: "desc" },
        take,
        ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
        include,
      });
      meta = buildPageMeta(rows, take);
    }

    return ok(rows, meta);
  } catch (e) {
    return handleError(e);
  }
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    await requireCsrf(request);
    const { id: stationId } = await params;
    const actor = await requireTenantActor(PERMISSIONS.TENANT_SHIFTS_WRITE.key, "STATION");
    const body = OpenShiftInput.parse(await request.json());
    const meta = requestMeta(request);

    // ARCH-009: the same service runs for offline sync (shift.open).
    const result = await openShift(actor, stationId, body);

    await audit({
      actorType: "TENANT_USER",
      actorId: actor.userId,
      action: "shift.open",
      tenantId: actor.tenantId,
      targetType: "ShiftLog",
      targetId: result.shiftLog.id,
      after: { attendantId: body.attendantId, nozzleId: body.nozzleId } as object,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });

    return ok(result);
  } catch (e) {
    return handleError(e);
  }
}
