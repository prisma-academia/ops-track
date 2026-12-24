import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/guards";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { DomainError } from "@/lib/api/domain-error";
import { fleetNetworkRepo, tenantScope } from "@/lib/db/repositories";
import { matchKey } from "@/lib/fleet/master-data";

const KIND = z.enum(["DEPOT", "STATION", "CUSTOMER_SITE", "OTHER"]);

/** DM-007: the tenant's places, with how many trips start and end at each. */
export const GET = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_FLEET_READ.key, module: "FLEET" },
  query: z.object({ kind: KIND.optional(), q: z.string().trim().max(100).optional() }),
  handler: async ({ query }) => ({ locations: await fleetNetworkRepo(tenantScope()).listLocations(query) }),
});

/** DM-007: add a place. Names are matched on their key, so "Kano Rd Stn" and "KANO ROAD" are one place. */
export const POST = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_FLEET_SETTINGS_WRITE.key, module: "FLEET" },
  body: z.object({ name: z.string().trim().min(2).max(120), kind: KIND.default("OTHER"), depotId: z.string().optional(), stationId: z.string().optional(), state: z.string().trim().max(60).optional() }),
  status: 201,
  handler: async ({ actor, body, meta }) => {
    const repo = fleetNetworkRepo(tenantScope());
    const key = matchKey(body.name);
    const clash = await repo.locationByKey(key);
    if (clash) throw new DomainError(409, "location_exists", `"${body.name}" is already set up as "${clash.name}".`);
    if (body.depotId) await repo.requireDepot(body.depotId);
    if (body.stationId) await repo.requireStation(body.stationId);
    const location = await repo.createLocation({ name: body.name, matchKey: key, kind: body.kind, depotId: body.depotId, stationId: body.stationId, state: body.state });
    await audit({ actorType: "TENANT_USER", actorId: actor.userId, tenantId: actor.tenantId, action: "location.create", targetType: "Location", targetId: location.id, after: { name: location.name, kind: location.kind }, ip: meta.ip, userAgent: meta.userAgent });
    return { location };
  },
});
