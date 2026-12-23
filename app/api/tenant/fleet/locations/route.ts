import { z } from "zod";
import { prisma } from "@/lib/db/client";
import { PERMISSIONS } from "@/lib/auth/guards";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { DomainError } from "@/lib/api/domain-error";
import { matchKey } from "@/lib/fleet/master-data";

const KIND = z.enum(["DEPOT", "STATION", "CUSTOMER_SITE", "OTHER"]);

/** DM-007: the tenant's places, with how many trips start and end at each. */
export const GET = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_FLEET_READ.key, module: "FLEET" },
  query: z.object({ kind: KIND.optional(), q: z.string().trim().max(100).optional() }),
  handler: async ({ actor, query }) => {
    const locations = await prisma.location.findMany({
      where: { tenantId: actor.tenantId, ...(query.kind ? { kind: query.kind } : {}), ...(query.q ? { OR: [{ name: { contains: query.q, mode: "insensitive" } }, { aliases: { has: query.q } }] } : {}) },
      orderBy: { name: "asc" },
      take: 500,
      select: { id: true, kind: true, name: true, aliases: true, depotId: true, stationId: true, state: true, active: true, _count: { select: { tripsFrom: true, tripsTo: true } } },
    });
    return { locations };
  },
});

/** DM-007: add a place. Names are matched on their key, so "Kano Rd Stn" and "KANO ROAD" are one place. */
export const POST = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_FLEET_SETTINGS_WRITE.key, module: "FLEET" },
  body: z.object({ name: z.string().trim().min(2).max(120), kind: KIND.default("OTHER"), depotId: z.string().optional(), stationId: z.string().optional(), state: z.string().trim().max(60).optional() }),
  status: 201,
  handler: async ({ actor, body, meta }) => {
    const key = matchKey(body.name);
    const clash = await prisma.location.findUnique({ where: { tenantId_matchKey: { tenantId: actor.tenantId, matchKey: key } }, select: { name: true } });
    if (clash) throw new DomainError(409, "location_exists", `"${body.name}" is already set up as "${clash.name}".`);
    if (body.depotId && !(await prisma.depot.findFirst({ where: { id: body.depotId, tenantId: actor.tenantId }, select: { id: true } }))) throw new DomainError(404, "not_found", "Depot not found.");
    if (body.stationId && !(await prisma.station.findFirst({ where: { id: body.stationId, tenantId: actor.tenantId }, select: { id: true } }))) throw new DomainError(404, "not_found", "Station not found.");
    const location = await prisma.location.create({ data: { tenantId: actor.tenantId, name: body.name, matchKey: key, kind: body.kind, aliases: [body.name], depotId: body.depotId ?? null, stationId: body.stationId ?? null, state: body.state ?? null } });
    await audit({ actorType: "TENANT_USER", actorId: actor.userId, tenantId: actor.tenantId, action: "location.create", targetType: "Location", targetId: location.id, after: { name: location.name, kind: location.kind }, ip: meta.ip, userAgent: meta.userAgent });
    return { location };
  },
});
