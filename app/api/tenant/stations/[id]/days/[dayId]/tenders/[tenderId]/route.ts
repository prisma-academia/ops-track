import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { removeTender } from "@/lib/station/tenders";

/** STN-004: remove a tender entered by mistake (only while the day is with the station). */
export const DELETE = defineRoute({
  auth: { kind: "tenant", module: "STATION" },
  handler: async ({ actor, params, meta }) => {
    const { id: stationId, dayId, tenderId } = params;
    await removeTender(actor, stationId, dayId, tenderId);
    await audit({ actorType: "TENANT_USER", actorId: actor.userId, action: "station.day.tender.remove", tenantId: actor.tenantId, targetType: "StationDayTender", targetId: tenderId, before: { dayId }, ip: meta.ip, userAgent: meta.userAgent });
    return { deleted: true };
  },
});
