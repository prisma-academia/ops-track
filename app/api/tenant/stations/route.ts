import { z } from "zod";
import { prisma } from "@/lib/db/client";
import { requireTenantActor, PERMISSIONS } from "@/lib/auth/guards";
import { assertWithinPlanLimit } from "@/lib/billing/limits";
import { audit, requestMeta } from "@/lib/auth/audit";
import { ok } from "@/lib/api/respond";
import { handleError, DomainError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { parsePagination, buildPageMeta, parseOffsetPagination, buildOffsetPageMeta } from "@/lib/api/pagination";
import { stationIncludeQuery, formatStationRows } from "@/lib/station-format";
import { resolveActiveOrgId, assertOrgAccess } from "@/lib/auth/org-scope";
import { assertTenantCapacity } from "@/lib/tenant/capacity";
import { Prisma } from "@/lib/generated/prisma/client";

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

const CreateStationSchema = z.object({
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

export async function GET(request: Request) {
  try {
    const actor = await requireTenantActor(PERMISSIONS.TENANT_STATIONS_READ.key, "STATION");
    const url = new URL(request.url);
    const useOffset = url.searchParams.has("page");
    const salesMin = url.searchParams.get("salesMin") ? Number(url.searchParams.get("salesMin")) : undefined;
    const salesMax = url.searchParams.get("salesMax") ? Number(url.searchParams.get("salesMax")) : undefined;
    const stockMin = url.searchParams.get("stockMin") ? Number(url.searchParams.get("stockMin")) : undefined;
    const stockMax = url.searchParams.get("stockMax") ? Number(url.searchParams.get("stockMax")) : undefined;
    
    const hasPostFilters = salesMin !== undefined || salesMax !== undefined || stockMin !== undefined || stockMax !== undefined;

    const activeOrgId = await resolveActiveOrgId(actor);
    const whereClause: any = { tenantId: actor.tenantId, ...(activeOrgId ? { organizationId: activeOrgId } : {}) };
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
  } catch (e) {
    return handleError(e);
  }
}

export async function POST(request: Request) {
  try {
    await requireCsrf(request);
    const actor = await requireTenantActor(PERMISSIONS.TENANT_STATIONS_WRITE.key, "STATION");
    const body = CreateStationSchema.parse(await request.json());
    await assertWithinPlanLimit(actor.tenantId, "stations");
    const meta = requestMeta(request);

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

    return ok({ station });
  } catch (e) {
    return handleError(e);
  }
}
