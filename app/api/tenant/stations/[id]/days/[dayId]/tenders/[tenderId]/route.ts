import { requireTenantActor } from "@/lib/auth/guards";
import { audit, requestMeta } from "@/lib/auth/audit";
import { ok } from "@/lib/api/respond";
import { handleError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { removeTender } from "@/lib/station/tenders";

type Ctx = { params: Promise<{ id: string; dayId: string; tenderId: string }> };

/** STN-004: remove a tender entered by mistake (only while the day is with the station). */
export async function DELETE(request: Request, ctx: Ctx) {
  try {
    await requireCsrf(request);
    const actor = await requireTenantActor(undefined, "STATION");
    const { id: stationId, dayId, tenderId } = await ctx.params;
    await removeTender(actor, stationId, dayId, tenderId);
    const meta = requestMeta(request);
    await audit({ actorType: "TENANT_USER", actorId: actor.userId, action: "station.day.tender.remove", tenantId: actor.tenantId, targetType: "StationDayTender", targetId: tenderId, before: { dayId }, ip: meta.ip, userAgent: meta.userAgent });
    return ok({ deleted: true });
  } catch (e) {
    return handleError(e);
  }
}
