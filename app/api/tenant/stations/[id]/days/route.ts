import { z } from "zod";
import { prisma } from "@/lib/db/client";
import { requireTenantActor } from "@/lib/auth/guards";
import { audit, requestMeta } from "@/lib/auth/audit";
import { ok } from "@/lib/api/respond";
import { handleError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { openDay } from "@/lib/station/day";
import { requireDayRead, serialiseDay } from "@/lib/station/day-api";

type Ctx = { params: Promise<{ id: string }> };

/** STN-001: recent station days, newest first. */
export async function GET(_request: Request, ctx: Ctx) {
  try {
    const actor = await requireTenantActor(undefined, "STATION");
    requireDayRead(actor);
    const { id: stationId } = await ctx.params;
    const days = await prisma.stationDay.findMany({ where: { tenantId: actor.tenantId, stationId }, orderBy: { businessDate: "desc" }, take: 60 });
    return ok(days.map((d) => serialiseDay(d, actor)));
  } catch (e) {
    return handleError(e);
  }
}

const Body = z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() });

/** Open today's day (or a past date not yet opened). Idempotent. */
export async function POST(request: Request, ctx: Ctx) {
  try {
    await requireCsrf(request);
    const actor = await requireTenantActor(undefined, "STATION");
    const { id: stationId } = await ctx.params;
    const body = Body.parse(await request.json().catch(() => ({})));
    const day = await openDay(actor, stationId, body.date);
    const meta = requestMeta(request);
    await audit({ actorType: "TENANT_USER", actorId: actor.userId, action: "station.day.open", tenantId: actor.tenantId, targetType: "StationDay", targetId: day.id, after: { stationId, businessDate: day.businessDate.toISOString().slice(0, 10) }, ip: meta.ip, userAgent: meta.userAgent });
    return ok(serialiseDay(day, actor));
  } catch (e) {
    return handleError(e);
  }
}
