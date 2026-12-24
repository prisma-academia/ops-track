import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { requireDayRead } from "@/lib/station/day-api";
import { addTender, TenderInput } from "@/lib/station/tenders";
import { stationDaysRepo, tenantScope } from "@/lib/db/repositories";

/** STN-004: the day's tenders. */
export const GET = defineRoute({
  auth: { kind: "tenant", module: "STATION" },
  handler: async ({ actor, params }) => {
    requireDayRead(actor);
    return stationDaysRepo(tenantScope()).tenders(params.id, params.dayId);
  },
});

/** STN-004: record a tender (cash, POS, transfer…) against the day. */
export const POST = defineRoute({
  auth: { kind: "tenant", module: "STATION" },
  body: TenderInput,
  handler: async ({ actor, body, params, meta }) => {
    const { id: stationId, dayId } = params;
    const row = await addTender(actor, stationId, dayId, body);
    await audit({ actorType: "TENANT_USER", actorId: actor.userId, action: "station.day.tender.add", tenantId: actor.tenantId, targetType: "StationDayTender", targetId: row.id, after: { dayId, method: body.method, amount: body.amount }, ip: meta.ip, userAgent: meta.userAgent });
    return { ...row, amount: Number(row.amount) };
  },
});
