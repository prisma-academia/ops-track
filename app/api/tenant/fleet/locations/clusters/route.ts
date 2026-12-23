import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/guards";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { applyClusters, proposeClusters } from "@/lib/fleet/master-data";

/** DM-007: free-text destinations and depots on older trips, grouped into proposed places. */
export const GET = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_FLEET_SETTINGS_WRITE.key, module: "FLEET" },
  handler: async ({ actor }) => proposeClusters(actor.tenantId),
});

/** DM-007: apply reviewed clusters: create or join locations, keep spellings as aliases, link the trips. */
export const POST = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_FLEET_SETTINGS_WRITE.key, module: "FLEET" },
  body: z.object({
    kind: z.enum(["DEPOT", "STATION", "CUSTOMER_SITE", "OTHER"]),
    clusters: z.array(z.object({ name: z.string().trim().min(2).max(120), spellings: z.array(z.string().max(200)).max(200), locationId: z.string().nullish() })).min(1).max(500),
  }),
  handler: async ({ actor, body, meta }) => {
    const result = await applyClusters({ tenantId: actor.tenantId, kind: body.kind, clusters: body.clusters });
    await audit({ actorType: "TENANT_USER", actorId: actor.userId, tenantId: actor.tenantId, action: "location.clusters_applied", targetType: "Location", targetId: null, after: { kind: body.kind, ...result }, ip: meta.ip, userAgent: meta.userAgent });
    return result;
  },
});
