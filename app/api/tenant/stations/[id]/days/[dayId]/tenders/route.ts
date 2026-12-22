import { prisma } from "@/lib/db/client";
import { requireTenantActor } from "@/lib/auth/guards";
import { audit, requestMeta } from "@/lib/auth/audit";
import { ok } from "@/lib/api/respond";
import { handleError, DomainError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { requireDayRead } from "@/lib/station/day-api";
import { addTender, TenderInput } from "@/lib/station/tenders";

type Ctx = { params: Promise<{ id: string; dayId: string }> };

/** STN-004: the day's tenders. */
export async function GET(_request: Request, ctx: Ctx) {
  try {
    const actor = await requireTenantActor(undefined, "STATION");
    requireDayRead(actor);
    const { id: stationId, dayId } = await ctx.params;
    const day = await prisma.stationDay.findFirst({ where: { id: dayId, tenantId: actor.tenantId, stationId }, select: { id: true } });
    if (!day) throw new DomainError(404, "not_found", "Station day not found.");
    const rows = await prisma.stationDayTender.findMany({ where: { dayId: day.id }, orderBy: { createdAt: "asc" } });
    return ok(rows.map((r) => ({ ...r, amount: Number(r.amount) })));
  } catch (e) {
    return handleError(e);
  }
}

export async function POST(request: Request, ctx: Ctx) {
  try {
    await requireCsrf(request);
    const actor = await requireTenantActor(undefined, "STATION");
    const { id: stationId, dayId } = await ctx.params;
    const body = TenderInput.parse(await request.json());
    const row = await addTender(actor, stationId, dayId, body);
    const meta = requestMeta(request);
    await audit({ actorType: "TENANT_USER", actorId: actor.userId, action: "station.day.tender.add", tenantId: actor.tenantId, targetType: "StationDayTender", targetId: row.id, after: { dayId, method: body.method, amount: body.amount }, ip: meta.ip, userAgent: meta.userAgent });
    return ok({ ...row, amount: Number(row.amount) });
  } catch (e) {
    return handleError(e);
  }
}
