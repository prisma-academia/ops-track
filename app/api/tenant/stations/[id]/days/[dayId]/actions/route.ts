import { z } from "zod";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { actOnDay, DAY_ACTIONS } from "@/lib/station/day";
import { serialiseDay } from "@/lib/station/day-api";
import { stationDaysRepo, tenantScope } from "@/lib/db/repositories";

const Body = z.object({
  action: z.enum(DAY_ACTIONS as [string, ...string[]]),
  reason: z.string().trim().max(500).optional().nullable(),
  version: z.number().int().positive().optional(),
});

/** STN-001: move a day through its lifecycle. */
export const POST = defineRoute({
  auth: { kind: "tenant", module: "STATION" },
  body: Body,
  handler: async ({ actor, body, params, meta }) => {
    const exists = await stationDaysRepo(tenantScope()).require(params.id, params.dayId);
    const day = await actOnDay(actor, params.dayId, body.action as (typeof DAY_ACTIONS)[number], { reason: body.reason, version: body.version });
    await audit({
      actorType: "TENANT_USER",
      actorId: actor.userId,
      action: `station.day.${body.action}`,
      tenantId: actor.tenantId,
      targetType: "StationDay",
      targetId: day.id,
      before: { status: exists.status },
      after: { status: day.status, reason: body.reason ?? null },
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    return serialiseDay(day, actor);
  },
});
