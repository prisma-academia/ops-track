import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/guards";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { MILESTONES } from "@/lib/fleet/trip";
import { recordMilestone } from "@/lib/fleet/trip-progress";

const Body = z.object({
  milestone: z.enum(MILESTONES),
  /** When it happened; defaults to now. */
  at: z.string().datetime({ offset: true }).optional(),
});

/** FLT-002: record that a trip loaded, departed or arrived. */
export const POST = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_FLEET_TRANSPORTS_WRITE.key, module: "FLEET" },
  body: Body,
  handler: async ({ actor, params, body, meta }) => {
    const { trip, data, updated } = await recordMilestone(actor.tenantId, params.id, body.milestone, body.at ? new Date(body.at) : null);
    await audit({
      module: "FLEET",
      actorType: "TENANT_USER",
      actorId: actor.userId,
      action: `transport.${body.milestone.toLowerCase()}`,
      tenantId: actor.tenantId,
      targetType: "Transport",
      targetId: trip.id,
      after: data as object,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    return { transport: updated };
  },
});
