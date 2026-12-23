import { z } from "zod";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { openDay } from "@/lib/station/day";
import { requireDayRead, serialiseDay } from "@/lib/station/day-api";
import { stationDaysRepo, tenantScope } from "@/lib/db/repositories";

/** STN-001: recent station days, newest first. */
export const GET = defineRoute({
  auth: { kind: "tenant", module: "STATION" },
  handler: async ({ actor, params }) => {
    requireDayRead(actor);
    const days = await stationDaysRepo(tenantScope()).recent(params.id);
    return days.map((d) => serialiseDay(d, actor));
  },
});

const Body = z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() });

/** Open today's day (or a past date not yet opened). Idempotent. */
export const POST = defineRoute({
  auth: { kind: "tenant", module: "STATION" },
  body: Body,
  handler: async ({ actor, body, params, meta }) => {
    const stationId = params.id;
    const day = await openDay(actor, stationId, body.date);
    await audit({ actorType: "TENANT_USER", actorId: actor.userId, action: "station.day.open", tenantId: actor.tenantId, targetType: "StationDay", targetId: day.id, after: { stationId, businessDate: day.businessDate.toISOString().slice(0, 10) }, ip: meta.ip, userAgent: meta.userAgent });
    return serialiseDay(day, actor);
  },
});
