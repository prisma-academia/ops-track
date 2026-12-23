import { z } from "zod";
import { prisma } from "@/lib/db/client";
import { PERMISSIONS, type TenantActor } from "@/lib/auth/permissions";
import { assertWithinPlanLimit } from "@/lib/billing/limits";
import { audit } from "@/lib/auth/audit";
import { ok } from "@/lib/api/respond";
import { DomainError } from "@/lib/api/domain-error";
import { parsePagination, buildPageMeta, parseOffsetPagination, buildOffsetPageMeta } from "@/lib/api/pagination";
import { stationIncludeQuery, formatStationRows } from "@/lib/station-format";
import { resolveActiveOrgId, assertOrgAccess } from "@/lib/auth/org-scope";
import { assertTenantCapacity } from "@/lib/tenant/capacity";
import { computeStationLedger, computeStationOverpayment } from "@/lib/sales/payments";
import { Prisma } from "@/lib/generated/prisma/client";

/**
 * The station list, a station with its ledger, and creating, editing and
 * deleting stations (moved out of the /api/tenant/stations routes, ARCH-003).
 */
type Meta = { ip: string | null; userAgent: string | null };

const STATE_PREFIX: Record<string, string> = {
  Abia: "ABI",
  Adamawa: "ADA",
  "Akwa Ibom": "AKW",
  Anambra: "ANA",
  Bauchi: "BAU",
  Bayelsa: "BAY",
  Benue: "BEN",
  Borno: "BOR",
  "Cross River": "CRS",
  Delta: "DEL",
  Ebonyi: "EBO",
  Edo: "EDO",
  Ekiti: "EKI",
  Enugu: "ENU",
  "Federal Capital Territory": "FCT",
  FCT: "FCT",
  Gombe: "GOM",
  Imo: "IMO",
  Jigawa: "JIG",
  Kaduna: "KDN",
  Kano: "KAN",
  Katsina: "KAT",
  Kebbi: "KEB",
  Kogi: "KOG",
  Kwara: "KWA",
  Lagos: "LAG",
  Nasarawa: "NAS",
  Niger: "NIG",
  Ogun: "OGU",
  Ondo: "OND",
  Osun: "OSU",
  Oyo: "OYO",
  Plateau: "PLA",
  Rivers: "RIV",
  Sokoto: "SOK",
  Taraba: "TAR",
  Yobe: "YOB",
  Zamfara: "ZAM",
};

function stationCodePrefix(state?: string | null) {
  const key = state?.trim() ?? "";
  const prefix = STATE_PREFIX[key] || (key ? key.slice(0, 3).toUpperCase() : "GEN");
  return `STN-${prefix}-`;
}

async function allocateStationCode(tenantId: string, state?: string | null) {
  const prefix = stationCodePrefix(state);
  const existing = await prisma.station.findMany({
    where: { tenantId, code: { startsWith: prefix } },
    select: { code: true },
  });
  let max = 0;
  for (const row of existing) {
    const sequence = Number(row.code.slice(prefix.length));
    if (Number.isInteger(sequence) && sequence > max) max = sequence;
  }
  return `${prefix}${String(max + 1).padStart(3, "0")}`;
}

export const CreateStationSchema = z.object({
  name: z.string().min(2).max(100),
  location: z.string().max(255).optional().nullable(),
  state: z.string().max(100).optional().nullable(),
  lga: z.string().max(100).optional().nullable(),
  ward: z.string().max(100).optional().nullable(),
  latitude: z.number().optional().nullable(),
  longitude: z.number().optional().nullable(),
  altitude: z.number().optional().nullable(),
  imageUrl: z.string().optional().nullable(),
  organizationId: z.string().min(1),
  staffUserIds: z.array(z.string()).optional(),
});

export const UpdateStationSchema = z.object({
  name: z.string().min(2).max(100).optional(),
  location: z.string().max(255).optional().nullable(),
  state: z.string().max(100).optional().nullable(),
  lga: z.string().max(100).optional().nullable(),
  ward: z.string().max(100).optional().nullable(),
  latitude: z.number().optional().nullable(),
  longitude: z.number().optional().nullable(),
  altitude: z.number().optional().nullable(),
  imageUrl: z.string().optional().nullable(),
  staffUserIds: z.array(z.string()).optional(),
});


/** The list (?page= offset paging with sales and stock filters, else ?cursor=), as a Response with paging meta. */
export async function listStations(actor: TenantActor, request: Request) {
  const url = new URL(request.url);
  const useOffset = url.searchParams.has("page");
  const salesMin = url.searchParams.get("salesMin") ? Number(url.searchParams.get("salesMin")) : undefined;
  const salesMax = url.searchParams.get("salesMax") ? Number(url.searchParams.get("salesMax")) : undefined;
  const stockMin = url.searchParams.get("stockMin") ? Number(url.searchParams.get("stockMin")) : undefined;
  const stockMax = url.searchParams.get("stockMax") ? Number(url.searchParams.get("stockMax")) : undefined;
  
  const hasPostFilters = salesMin !== undefined || salesMax !== undefined || stockMin !== undefined || stockMax !== undefined;

  const activeOrgId = await resolveActiveOrgId(actor);
  const whereClause: Prisma.StationWhereInput = { tenantId: actor.tenantId, ...(activeOrgId ? { organizationId: activeOrgId } : {}) };
  const stationId = url.searchParams.get("stationId");
  if (stationId && stationId !== "ALL") {
    whereClause.id = stationId;
  }

  if (useOffset) {
    const { page, take, skip } = parseOffsetPagination(url.searchParams);
    
    const include = stationIncludeQuery;

    if (hasPostFilters) {
      // Fetch all, format, post-filter, then paginate
      const rawRows = await prisma.station.findMany({
        where: whereClause,
        orderBy: { createdAt: "asc" },
        include,
      });
      
      let rows = await formatStationRows(rawRows);
      
      // Post-filtering
      rows = rows.filter((r) => {
        const totalSales = r.todaySales.PMS + r.todaySales.AGO + r.todaySales.LPG;
        const totalStock = r.remainingVolume;
        if (salesMin !== undefined && totalSales < salesMin) return false;
        if (salesMax !== undefined && totalSales > salesMax) return false;
        if (stockMin !== undefined && totalStock < stockMin) return false;
        if (stockMax !== undefined && totalStock > stockMax) return false;
        return true;
      });

      const totalCount = rows.length;
      const pagedRows = rows.slice(skip, skip + take);
      
      return ok(pagedRows, buildOffsetPageMeta(totalCount, page, take));
    } else {
      const [totalCount, rawRows] = await Promise.all([
        prisma.station.count({
          where: whereClause,
        }),
        prisma.station.findMany({
          where: whereClause,
          orderBy: { createdAt: "asc" },
          take,
          skip,
          include,
        }),
      ]);
      
      const rows = await formatStationRows(rawRows);
      return ok(rows, buildOffsetPageMeta(totalCount, page, take));
    }
  } else {
    const { cursor, take } = parsePagination(url.searchParams);
  
    const include = stationIncludeQuery;

    const rawRows = await prisma.station.findMany({
      where: whereClause,
      orderBy: { createdAt: "asc" },
      take,
      ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
      include,
    });
  
    const rows = await formatStationRows(rawRows);

    return ok(rows, buildPageMeta(rows, take));
  }
}

/** Create a station with the next free code for its state (STN-LAG-001…). */
export async function createStation(actor: TenantActor, body: z.output<typeof CreateStationSchema>, meta: Meta) {
  await assertWithinPlanLimit(actor.tenantId, "stations");

  // Verify actor can add to this org
  assertOrgAccess(actor, body.organizationId);

  // Verify org belongs to tenant
  const org = await prisma.organization.findUnique({
    where: { id: body.organizationId, tenantId: actor.tenantId }
  });
  if (!org) {
    throw new DomainError(404, "org_not_found", "Organization not found.");
  }

  // Verify staff belongs to tenant and has STATION module enabled
  if (body.staffUserIds && body.staffUserIds.length > 0) {
    const validStaffCount = await prisma.tenantUser.count({
      where: {
        id: { in: body.staffUserIds },
        tenantId: actor.tenantId,
        activeModules: { has: "STATION" },
      },
    });
    if (validStaffCount !== body.staffUserIds.length) {
      throw new DomainError(400, "invalid_staff", "Assigned station manager must be an active user with the station module enabled.");
    }
  }

  await assertTenantCapacity(actor.tenantId, "stations");

  // Connect staff if provided
  const staffConnect = body.staffUserIds && body.staffUserIds.length > 0
    ? body.staffUserIds.map((id) => ({ id }))
    : [];

  let station: Awaited<ReturnType<typeof prisma.station.create>> | null = null;
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = await allocateStationCode(actor.tenantId, body.state);
    try {
      station = await prisma.station.create({
        data: {
          tenantId: actor.tenantId,
          organizationId: body.organizationId,
          code,
          name: body.name,
          location: body.location ?? null,
          state: body.state ?? null,
          lga: body.lga ?? null,
          ward: body.ward ?? null,
          latitude: body.latitude ?? null,
          longitude: body.longitude ?? null,
          altitude: body.altitude ?? null,
          imageUrl: body.imageUrl ?? null,
          staff: {
            connect: staffConnect,
          },
        },
        include: {
          staff: {
            select: {
              id: true,
              email: true,
              firstName: true,
              lastName: true,
            },
          },
        },
      });
      break;
    } catch (error) {
      const taken =
        error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
      if (!taken || attempt === 4) throw error;
    }
  }
  if (!station) {
    throw new DomainError(409, "code_taken", "Could not assign a unique station code.");
  }

  await audit({
    actorType: "TENANT_USER",
    actorId: actor.userId,
    action: "station.create",
    tenantId: actor.tenantId,
    targetType: "Station",
    targetId: station.id,
    after: { code: station.code, name: station.name } as object,
    ip: meta.ip,
    userAgent: meta.userAgent,
  });

  return { station };
}

/** A station with staff, tanks, pumps, latest prices and its ledger. */
export async function stationDetail(actor: TenantActor, id: string) {
  const station = await prisma.station.findUnique({
    where: { id },
    include: {
      staff: {
        select: {
          id: true,
          email: true,
          firstName: true,
          lastName: true,
        },
      },
      tanks: true,
      pumps: {
        include: {
          nozzles: true,
        },
      },
      priceControls: {
        orderBy: { effectiveFrom: "desc" },
        take: 5,
      },
    },
  });

  if (!station || station.tenantId !== actor.tenantId) {
    throw new DomainError(404, "not_found", "Station not found.");
  }

  const [derivedBalance, ledgerSummary] = await Promise.all([
    computeStationOverpayment(id, actor.tenantId),
    computeStationLedger(id, actor.tenantId),
  ]);

  return { ...station, derivedBalance, ledgerSummary };
}

/** Edit a station (owners, station writers, or staff allowed to update station information). */
export async function updateStation(actor: TenantActor, id: string, body: z.output<typeof UpdateStationSchema>, meta: Meta) {
  const existing = await prisma.station.findUnique({ where: { id } });
  if (!existing || existing.tenantId !== actor.tenantId) {
    throw new DomainError(404, "not_found", "Station not found.");
  }

  // Verify staff belongs to tenant and has STATION module enabled
  if (body.staffUserIds && body.staffUserIds.length > 0) {
    const validStaffCount = await prisma.tenantUser.count({
      where: {
        id: { in: body.staffUserIds },
        tenantId: actor.tenantId,
        activeModules: { has: "STATION" },
      },
    });
    if (validStaffCount !== body.staffUserIds.length) {
      throw new DomainError(400, "invalid_staff", "Assigned station manager must be an active user with the station module enabled.");
    }
  }

  // Set up staff changes
  const staffData = body.staffUserIds
    ? {
        set: body.staffUserIds.map((userId) => ({ id: userId })),
      }
    : undefined;

  const station = await prisma.station.update({
    where: { id },
    data: {
      name: body.name,
      location: body.location,
      state: body.state,
      lga: body.lga,
      ward: body.ward,
      latitude: body.latitude,
      longitude: body.longitude,
      altitude: body.altitude,
      imageUrl: body.imageUrl,
      staff: staffData,
    },
    include: {
      staff: {
        select: {
          id: true,
          email: true,
        },
      },
    },
  });

  await audit({
    actorType: "TENANT_USER",
    actorId: actor.userId,
    action: "station.update",
    tenantId: actor.tenantId,
    targetType: "Station",
    targetId: station.id,
    before: { code: existing.code, name: existing.name } as object,
    after: { code: station.code, name: station.name } as object,
    ip: meta.ip,
    userAgent: meta.userAgent,
  });

  return { station };
}

export async function deleteStation(actor: TenantActor, id: string, meta: Meta) {
  const station = await prisma.station.findUnique({ where: { id } });
  if (!station || station.tenantId !== actor.tenantId) {
    throw new DomainError(404, "not_found", "Station not found.");
  }

  await prisma.station.delete({ where: { id } });

  await audit({
    actorType: "TENANT_USER",
    actorId: actor.userId,
    action: "station.delete",
    tenantId: actor.tenantId,
    targetType: "Station",
    targetId: id,
    before: { code: station.code, name: station.name } as object,
    ip: meta.ip,
    userAgent: meta.userAgent,
  });

  return { success: true };
}

export const UpdateLocationPhotoSchema = z.object({
  imageUrl: z.string().min(1, "Image URL is required"),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  altitude: z.number().optional().nullable(),
  location: z.string().max(255).optional().nullable(),
});

/**
 * The station's photo and position, captured on site. Staff who may only
 * update station information lose that right once the capture is saved, so
 * it can't be changed again until an admin turns it back on.
 */
export async function updateStationLocationPhoto(actor: TenantActor, id: string, body: z.output<typeof UpdateLocationPhotoSchema>, meta: Meta) {
  const canMobileUpdate = actor.permissions.has(PERMISSIONS.TENANT_STATION_INFO_UPDATE.key);
  const canAdminWrite = actor.isOwner || actor.permissions.has(PERMISSIONS.TENANT_STATIONS_WRITE.key);
  if (!canMobileUpdate && !canAdminWrite) {
    throw new DomainError(403, "forbidden", "You do not have permission to update station information.");
  }

  const existing = await prisma.station.findUnique({
    where: { id },
    select: { id: true, tenantId: true, name: true, code: true, imageUrl: true, latitude: true, longitude: true, altitude: true, location: true },
  });
  if (!existing || existing.tenantId !== actor.tenantId) {
    throw new DomainError(404, "not_found", "Station not found.");
  }

  const before = {
    imageUrl: existing.imageUrl,
    latitude: existing.latitude ? Number(existing.latitude) : null,
    longitude: existing.longitude ? Number(existing.longitude) : null,
    altitude: existing.altitude ? Number(existing.altitude) : null,
    location: existing.location,
  };

  const updatedStation = await prisma.station.update({
    where: { id },
    data: {
      imageUrl: body.imageUrl,
      latitude: body.latitude,
      longitude: body.longitude,
      altitude: body.altitude ?? null,
      ...(body.location !== undefined ? { location: body.location } : {}),
    },
  });

  let permissionRevoked = false;
  if (!canAdminWrite && canMobileUpdate) {
    const userRecord = await prisma.tenantUser.findUnique({ where: { id: actor.userId }, select: { stationPermissions: true } });
    if (userRecord) {
      const nextPerms = userRecord.stationPermissions.filter((p) => p !== PERMISSIONS.TENANT_STATION_INFO_UPDATE.key && p !== "mobile.tenant.station-info:update");
      await prisma.tenantUser.update({ where: { id: actor.userId }, data: { stationPermissions: nextPerms } });
      permissionRevoked = true;
    }
  }

  await audit({
    actorType: "TENANT_USER",
    actorId: actor.userId,
    action: "station.update_location_photo",
    tenantId: actor.tenantId,
    targetType: "Station",
    targetId: id,
    before,
    after: {
      imageUrl: updatedStation.imageUrl,
      latitude: updatedStation.latitude ? Number(updatedStation.latitude) : null,
      longitude: updatedStation.longitude ? Number(updatedStation.longitude) : null,
      altitude: updatedStation.altitude ? Number(updatedStation.altitude) : null,
      location: updatedStation.location,
      permissionRevoked,
    },
    ip: meta.ip,
    userAgent: meta.userAgent,
  });

  return { station: updatedStation, permissionRevoked };
}
