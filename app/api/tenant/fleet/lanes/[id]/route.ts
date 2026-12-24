import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/guards";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { fleetNetworkRepo, tenantScope } from "@/lib/db/repositories";

const hoursOrNull = z.union([z.coerce.number().positive().max(2000), z.null()]).optional();

/** FLT-009: a lane's normal transit time and demurrage terms (free hours at the destination, charge per day after). */
export const PATCH = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_FLEET_SETTINGS_WRITE.key, module: "FLEET" },
  body: z.object({
    standardTransitHours: hoursOrNull,
    demurrageFreeHours: z.union([z.coerce.number().min(0).max(2000), z.null()]).optional(),
    demurrageRatePerDay: z.union([z.coerce.number().min(0).max(100_000_000), z.null()]).optional(),
  }),
  handler: async ({ actor, body, params, meta }) => {
    const { before, after } = await fleetNetworkRepo(tenantScope()).updateLaneTerms((params as { id: string }).id, body);
    await audit({
      module: "FLEET", actorType: "TENANT_USER", actorId: actor.userId, tenantId: actor.tenantId, action: "lane.terms.update", targetType: "Lane", targetId: after.id,
      before: before as object, after: after as object, ip: meta.ip, userAgent: meta.userAgent,
    });
    return { lane: { id: after.id, standardTransitHours: after.standardTransitHours === null ? null : Number(after.standardTransitHours), demurrageFreeHours: after.demurrageFreeHours === null ? null : Number(after.demurrageFreeHours), demurrageRatePerDay: after.demurrageRatePerDay === null ? null : Number(after.demurrageRatePerDay) } };
  },
});
